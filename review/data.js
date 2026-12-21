// The review queue's reads and writes. The Mac review server uses them with your Firebase
// CLI login, and the review page on the site uses them with your Google sign-in. Either
// way Firestore gets a bearer token, and its rules decide what that token may do.
export const project = "doodle-clock-hy"
const hourCap = 900_000 // stay under Firestore's 1 MB per document

// token() resolves to the bearer token, originals() to the minutes the clock shipped with.
export function reviewStore({token, originals, host = "https://firestore.googleapis.com"}) {
  const documents = `projects/${project}/databases/(default)/documents`
  const base = `${host}/v1/${documents}`

  async function firestore(method, url, body) {
    const response = await fetch(url, {
      method,
      headers: {Authorization: `Bearer ${await token()}`, "Content-Type": "application/json"},
      body: body && JSON.stringify(body),
    })
    if (response.status === 404 && method === "GET") return null
    if (!response.ok) {
      const details = await response.json()
      const error = new Error(details.error?.message || `Firestore returned ${response.status}`)
      error.code = details.error?.status
      throw error
    }
    return response.json()
  }

  // Drawings waiting for review are in "submissions". Rejected ones move to "rejected",
  // which only this tool can read, so nothing is lost and they can be put back.
  async function queue(collection) {
    const list = []
    let pageToken = ""
    do {
      const page = await firestore("GET", `${base}/${collection}?pageSize=300&orderBy=createdAt${pageToken && "&pageToken=" + pageToken}`)
      for (const doc of page?.documents || []) {
        list.push({
          id: doc.name.split("/").pop(),
          minute: Number(doc.fields.minute.integerValue),
          strokes: parseDrawing(doc.fields.strokes.stringValue),
          createdAt: doc.fields.createdAt?.timestampValue,
          rejectedAt: doc.fields.rejectedAt?.timestampValue,
          inGallery: doc.fields.inGallery?.booleanValue === true,
          galleryName: doc.fields.galleryName?.stringValue,
          name: doc.fields.name?.stringValue || "",
          place: doc.fields.place?.stringValue || "",
        })
      }
      pageToken = page?.nextPageToken || ""
    } while (pageToken)
    return list
  }

  // A visitor can submit arbitrary text. Keep even an invalid sketch reviewable.
  function parseDrawing(text) {
    try {
      const strokes = JSON.parse(text)
      if (Array.isArray(strokes) && strokes.every(line => Array.isArray(line) && line.length === 3 &&
          line.every(axis => Array.isArray(axis) && axis.length && axis.length === line[0].length &&
            axis.every(Number.isFinite)))) return strokes
    } catch {}
    return []
  }

  async function coverage() {
    const index = await firestore("GET", `${base}/public/index`)
    const fields = index?.fields?.minutes?.mapValue?.fields || {}
    const counts = Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, Number(value.integerValue)]))
    return {originals: await originals(), counts}
  }

  // A quiet minute costs one read, regardless of the size of the queue.
  async function latestSubmission() {
    const page = await firestore("GET", `${base}/submissions?pageSize=1&orderBy=createdAt%20desc&mask.fieldPaths=createdAt`)
    return page?.documents?.[0]?.name.split("/").pop() || null
  }

  // Move a drawing between the review queue and the archive in one step.
  async function move(id, from, to) {
    const doc = await firestore("GET", `${base}/${from}/${id}`)
    if (!doc) throw new Error("Already handled")
    if (doc.fields.inGallery?.booleanValue) throw new Error("Remove this drawing from the gallery first.")
    const {rejectedAt, ...fields} = doc.fields
    if (to === "rejected") fields.rejectedAt = {timestampValue: new Date().toISOString()}
    await firestore("POST", `${base}:commit`, {writes: [
      {update: {name: `${documents}/${to}/${id}`, fields}, currentDocument: {exists: false}},
      {delete: doc.name, currentDocument: {updateTime: doc.updateTime}}
    ]})
  }

  // Approved drawings live in public/hour-0 … public/hour-11, as {minutes: {"221": [{strokes, at}, …]}}.
  const hourOf = minute => Math.floor(minute / 60)

  // A gallery pick keeps its private original in the archive. Only the drawing,
  // submission time and reviewed name go in the public copy, never the archive id.
  async function gallery(body, add, rename = false) {
    const from = add && body.from === "submissions" ? "submissions" : "rejected"
    if (typeof body.id !== "string" || !body.id || body.id.includes("/")) throw new Error("Missing drawing")
    const doc = await firestore("GET", `${base}/${from}/${body.id}`)
    if (!doc || !!doc.fields.inGallery?.booleanValue !== (rename || !add)) throw new Error("Already handled")
    const fields = {...doc.fields}
    const minute = Number(fields.minute.integerValue)
    const bucket = `public/gallery-${hourOf(minute)}`
    const group = await firestore("GET", `${base}/${bucket}`)
    const minutes = group?.fields?.minutes?.mapValue?.fields || {}
    const entries = minutes[minute]?.arrayValue.values || []
    const index = entries.findIndex(({mapValue:{fields:entry}}) =>
      entry.at.timestampValue === fields.createdAt.timestampValue &&
      entry.strokes.stringValue === fields.strokes.stringValue)
    if (add) {
      if (rename) {
        if (index === -1) throw new Error("Gallery drawing has changed")
        if ((fields.galleryName?.stringValue ?? "") !== body.previous) throw new Error("Name changed. Refresh first.")
      } else if (index !== -1) throw new Error("Already in the gallery")
      if (!parseDrawing(fields.strokes.stringValue).length) throw new Error("Can't display this drawing")
      const name = String(body.name ?? fields.name?.stringValue ?? "").trim().slice(0, 24)
      const entry = {strokes: fields.strokes, at: fields.createdAt}
      if (name) entry.name = {stringValue: name}
      if (rename) entries[index] = {mapValue:{fields:entry}}
      else entries.push({mapValue: {fields: entry}})
      fields.inGallery = {booleanValue:true}
      fields.galleryName = {stringValue:name}
      fields.rejectedAt ??= {timestampValue:new Date().toISOString()}
    } else {
      if (index === -1) throw new Error("Gallery drawing has changed")
      entries.splice(index, 1)
      delete fields.inGallery
      delete fields.galleryName
    }
    if (entries.length) minutes[minute] = {arrayValue:{values:entries}}
    else delete minutes[minute]
    const publicFields = {minutes:{mapValue:{fields:minutes}}}
    if (add && JSON.stringify(publicFields).length > hourCap) throw new Error("This gallery hour is full")
    // A concurrent review or another pick in this hour must never be overwritten.
    const writes = [
      {update:{name:`${documents}/${bucket}`, fields:publicFields},
        currentDocument:group ? {updateTime:group.updateTime} : {exists:false}},
      {update:{name:`${documents}/rejected/${body.id}`, fields},
        currentDocument:from === "rejected" ? {updateTime:doc.updateTime} : {exists:false}}
    ]
    if (from === "submissions") writes.push({delete:doc.name, currentDocument:{updateTime:doc.updateTime}})
    await firestore("POST", `${base}:commit`, {writes})
    return {ok:true, inGallery:add, galleryName:fields.galleryName?.stringValue, rejectedAt:fields.rejectedAt.timestampValue}
  }

  async function readHour(hour) {
    const doc = await firestore("GET", `${base}/public/hour-${hour}`)
    return {doc, minutes: doc?.fields?.minutes?.mapValue?.fields || {}}
  }

  // The hour, its public counts and the pending drawing must change together.
  // A stale snapshot fails the entire commit, so retry using the latest drawings.
  async function changeMinute(minute, edit, submission, restore) {
    const hour = hourOf(minute)
    const hourName = `${documents}/public/hour-${hour}`
    const indexName = `${documents}/public/index`
    const version = doc => doc ? {updateTime: doc.updateTime} : {exists: false}
    for (let attempt = 0; ; attempt++) {
      const [{doc, minutes}, index] = await Promise.all([
        readHour(hour), firestore("GET", `${base}/public/index`)
      ])
      const drawings = minutes[minute]?.arrayValue.values || []
      edit(drawings)
      if (drawings.length) minutes[minute] = {arrayValue: {values: drawings}}
      else delete minutes[minute]

      const fields = {minutes: {mapValue: {fields: minutes}}}
      if (JSON.stringify(fields).length > hourCap) throw new Error("This hour is full; remove a published drawing first.")
      const counts = index?.fields?.minutes?.mapValue?.fields || {}
      for (let m = hour * 60; m < hour * 60 + 60; m++) {
        const count = minutes[m]?.arrayValue.values?.length
        if (count) counts[m] = {integerValue: String(count)}
        else delete counts[m]
      }
      const writes = [
        {update: {name: hourName, fields}, currentDocument: version(doc)},
        {update: {name: indexName, fields: {minutes: {mapValue: {fields: counts}}}}, currentDocument: version(index)}
      ]
      if (submission) writes.push({delete: submission.name, currentDocument: version(submission)})
      if (restore) writes.push({update: restore, currentDocument: {exists: false}})
      try {
        await firestore("POST", `${base}:commit`, {writes})
        return
      } catch (error) {
        if (attempt >= 5 || !["ABORTED", "FAILED_PRECONDITION", "ALREADY_EXISTS", "NOT_FOUND"].includes(error.code)) throw error
        if (submission && !await firestore("GET", `${host}/v1/${submission.name}`)) {
          throw new Error("Already handled")
        }
        await new Promise(resolve => setTimeout(resolve, (20 + Math.random() * 40) * 2 ** attempt))
      }
    }
  }

  // Undo receipts stay in memory, on the Mac server or in the open page. No moderation metadata is published.
  const approvals = new Map()
  // A drawing usually goes to the minute it was drawn for. One that reads as another minute
  // can be published there instead, from the queue or from the archive.
  async function approve(id, edits = {}) {
    const from = edits.from === "rejected" ? "rejected" : "submissions"
    const doc = await firestore("GET", `${base}/${from}/${id}`)
    if (!doc) throw new Error("Already handled")
    if (doc.fields.inGallery?.booleanValue) throw new Error("Remove this drawing from the gallery first.")
    const minute = edits.minute === undefined ? Number(doc.fields.minute.integerValue) : edits.minute
    if (!Number.isInteger(minute) || minute < 0 || minute > 719) throw new Error("Not a minute on the clock")
    const name = String(edits.name ?? doc.fields.name?.stringValue ?? "").trim().slice(0, 24)
    const place = String(edits.place ?? doc.fields.place?.stringValue ?? "").trim().slice(0, 40)
    const fields = {strokes: doc.fields.strokes, at: doc.fields.createdAt}
    if (name) fields.name = {stringValue: name}
    if (place) fields.place = {stringValue: place}
    await changeMinute(minute, drawings => drawings.push({mapValue: {fields}}), doc)
    const receipt = crypto.randomUUID()
    approvals.set(receipt, {minute, original: {name: doc.name, fields: doc.fields}, fields})
    if (approvals.size > 100) approvals.delete(approvals.keys().next().value)
    return receipt
  }

  async function undoApproval(receipt) {
    const approved = approvals.get(receipt)
    if (!approved) throw new Error("Undo expired. Refresh to see the latest drawings.")
    const {minute, original, fields} = approved
    await changeMinute(minute, drawings => {
      const matches = drawings.filter(({mapValue: {fields: entry}}) =>
        entry.at.timestampValue === fields.at.timestampValue &&
        entry.strokes.stringValue === fields.strokes.stringValue &&
        entry.name?.stringValue === fields.name?.stringValue &&
        entry.place?.stringValue === fields.place?.stringValue)
      if (matches.length !== 1) throw new Error("Published drawing changed. Refresh before continuing.")
      drawings.splice(drawings.indexOf(matches[0]), 1)
    }, null, original)
    approvals.delete(receipt)
  }

  async function published() {
    const list = []
    const hours = await Promise.all(Array.from({length: 12}, (_, hour) => readHour(hour)))
    for (const {minutes} of hours) {
      for (const [minute, entry] of Object.entries(minutes)) {
        const drawings = entry.arrayValue.values || []
        drawings.forEach(({mapValue: {fields}}, index) => list.push({
          minute: Number(minute), index, at: fields.at.timestampValue,
          name: fields.name?.stringValue || "", place: fields.place?.stringValue || "",
          strokes: parseDrawing(fields.strokes.stringValue)
        }))
      }
    }
    return list.sort((a, b) => a.minute - b.minute)
  }

  function publishedPosition(drawings, at) {
    const matches = drawings.filter(entry => entry.mapValue.fields.at.timestampValue === at)
    if (matches.length !== 1) throw new Error("Drawing changed. Refresh before continuing.")
    return drawings.indexOf(matches[0])
  }

  // Return the exact published sketch to the private queue in the same commit
  // that updates both the hour and the coverage index. Keep its time and ink.
  async function requeue({minute, at}) {
    if (!Number.isInteger(minute) || minute < 0 || minute > 719 || !at) throw new Error("Refresh before removing")
    const id = crypto.randomUUID()
    const restored = {name:`${documents}/submissions/${id}`}
    await changeMinute(minute, drawings => {
      const [entry] = drawings.splice(publishedPosition(drawings, at), 1)
      const {at:createdAt, ...fields} = entry.mapValue.fields
      restored.fields = {...fields, createdAt, minute:{integerValue:String(minute)}}
    }, null, restored)
    return {id, name:restored.fields.name?.stringValue || "", place:restored.fields.place?.stringValue || ""}
  }

  async function rename(body) {
    const name = String(body.name ?? "").trim().slice(0,24)
    function setName(fields) {
      if ((fields.name?.stringValue || "") !== body.previous) throw new Error("Name changed. Refresh first.")
      if (name) fields.name = {stringValue:name}
      else delete fields.name
    }
    if (body.from === "published") {
      if (!Number.isInteger(body.minute) || body.minute < 0 || body.minute > 719 || !body.at) throw new Error("Invalid time")
      await changeMinute(body.minute, drawings => {
        setName(drawings[publishedPosition(drawings, body.at)].mapValue.fields)
      })
    } else if (body.from === "gallery") {
      await gallery({...body, from:"rejected", name}, true, true)
    } else {
      if (!["submissions","rejected"].includes(body.from) || !body.id || body.id.includes("/")) throw new Error("Invalid drawing")
      const doc = await firestore("GET", `${base}/${body.from}/${body.id}`)
      if (!doc || doc.fields.inGallery?.booleanValue) throw new Error("Already handled")
      setName(doc.fields)
      await firestore("POST", `${base}:commit`, {writes:[
        {update:{name:doc.name, fields:doc.fields}, currentDocument:{updateTime:doc.updateTime}}
      ]})
    }
    return {ok:true, name}
  }

  // Move a published drawing to another minute. It is added there before it leaves the old
  // minute, so it is never missing from the clock in between.
  async function republish(minute, at, to) {
    if (!Number.isInteger(to) || to < 0 || to > 719) throw new Error("Not a minute on the clock")
    if (to === minute) throw new Error("Already at that minute")
    const same = entry => entry.mapValue.fields.at.timestampValue === at
    const {minutes} = await readHour(hourOf(minute))
    const moving = (minutes[minute]?.arrayValue.values || []).find(same)
    if (!moving) throw new Error("Already removed")
    const strokes = moving.mapValue.fields.strokes.stringValue
    // A retry mustn't add it twice.
    await changeMinute(to, drawings => {
      if (!drawings.some(entry => same(entry) && entry.mapValue.fields.strokes.stringValue === strokes)) drawings.push(moving)
    })
    await changeMinute(minute, drawings => drawings.splice(publishedPosition(drawings, at), 1))
  }

  // One entry point for the review page, whichever side it runs on.
  const calls = {
    latest: () => latestSubmission(),
    coverage: () => coverage(),
    pending: () => queue("submissions"),
    rejected: () => queue("rejected"),
    published: () => published(),
    gallery: body => gallery(body, true),
    "remove-gallery": body => gallery(body, false),
    approve: async body => ({ok: true, receipt: await approve(body.id, body)}),
    "undo-approve": async body => { await undoApproval(body.receipt); return {ok: true} },
    reject: async body => { await move(body.id, "submissions", "rejected"); return {ok: true} },
    restore: async body => { await move(body.id, "rejected", "submissions"); return {ok: true} },
    unpublish: requeue,
    requeue,
    rename,
    move: async body => { await republish(body.minute, body.at, body.to); return {ok: true} },
  }
  return (path, body = {}) => calls[path](body)
}

// These change drawings, so the Mac server only takes them as a POST from its own page.
export const changes = ["approve", "undo-approve", "reject", "restore", "unpublish", "requeue", "rename", "move", "gallery", "remove-gallery"]
export const reads = ["latest", "coverage", "pending", "rejected", "published"]
