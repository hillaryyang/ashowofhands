// Private review page for visitor drawings. Run on your Mac:  node review/server.mjs
// It uses your Firebase CLI login (firebase login), listens only on this computer,
// and never ships to the website.
import http from "node:http"
import {readFile} from "node:fs/promises"
import {execFile} from "node:child_process"
import {homedir} from "node:os"
import path from "node:path"
import {fileURLToPath} from "node:url"

const project = "doodle-clock-hy"
const documents = `projects/${project}/databases/(default)/documents`
const base = `${process.env.FIRESTORE_HOST || "https://firestore.googleapis.com"}/v1/${documents}`
const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const port = Number(process.env.PORT || 8732)
const hourCap = 900_000 // stay under Firestore's 1 MB per document

async function token() {
  const file = path.join(homedir(), ".config/configstore/firebase-tools.json")
  let {tokens} = JSON.parse(await readFile(file, "utf8"))
  if (!tokens?.access_token) throw new Error("Not signed in. Run: firebase login")
  if (tokens.expires_at < Date.now() + 60_000) {
    // Any firebase command refreshes the saved login.
    await new Promise(done => execFile("firebase", ["projects:list", "--json"], () => done()))
    tokens = JSON.parse(await readFile(file, "utf8")).tokens
  }
  return tokens.access_token
}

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
        strokes: JSON.parse(doc.fields.strokes.stringValue),
        createdAt: doc.fields.createdAt?.timestampValue,
        rejectedAt: doc.fields.rejectedAt?.timestampValue,
        name: doc.fields.name?.stringValue || "",
        place: doc.fields.place?.stringValue || "",
      })
    }
    pageToken = page?.nextPageToken || ""
  } while (pageToken)
  return list
}

// Move a drawing between the review queue and the archive in one step.
async function move(id, from, to) {
  const doc = await firestore("GET", `${base}/${from}/${id}`)
  if (!doc) throw new Error("Already handled")
  const {rejectedAt, ...fields} = doc.fields
  if (to === "rejected") fields.rejectedAt = {timestampValue: new Date().toISOString()}
  await firestore("POST", `${base}:commit`, {writes: [
    {update: {name: `${documents}/${to}/${id}`, fields}},
    {delete: doc.name, currentDocument: {updateTime: doc.updateTime}}
  ]})
}

// Approved drawings live in public/hour-0 … public/hour-11, as {minutes: {"221": [{strokes, at}, …]}}.
const hourOf = minute => Math.floor(minute / 60)
async function readHour(hour) {
  const doc = await firestore("GET", `${base}/public/hour-${hour}`)
  return {doc, minutes: doc?.fields?.minutes?.mapValue?.fields || {}}
}

// The hour, its public counts and the pending drawing must change together.
// A stale snapshot fails the entire commit, so retry using the latest drawings.
async function changeMinute(minute, edit, submission) {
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
    try {
      await firestore("POST", `${base}:commit`, {writes})
      return
    } catch (error) {
      if (attempt >= 5 || !["ABORTED", "FAILED_PRECONDITION", "ALREADY_EXISTS", "NOT_FOUND"].includes(error.code)) throw error
      if (submission && !await firestore("GET", `${base}/submissions/${submission.name.split("/").pop()}`)) {
        throw new Error("Already handled")
      }
      await new Promise(resolve => setTimeout(resolve, (20 + Math.random() * 40) * 2 ** attempt))
    }
  }
}

async function approve(id, edits = {}) {
  const doc = await firestore("GET", `${base}/submissions/${id}`)
  if (!doc) throw new Error("Already handled")
  const minute = Number(doc.fields.minute.integerValue)
  const name = String(edits.name ?? doc.fields.name?.stringValue ?? "").trim().slice(0, 24)
  const place = String(edits.place ?? doc.fields.place?.stringValue ?? "").trim().slice(0, 40)
  const fields = {strokes: doc.fields.strokes, at: doc.fields.createdAt}
  if (name) fields.name = {stringValue: name}
  if (place) fields.place = {stringValue: place}
  await changeMinute(minute, drawings => drawings.push({mapValue: {fields}}), doc)
}

async function published() {
  const list = []
  for (let hour = 0; hour < 12; hour++) {
    const {minutes} = await readHour(hour)
    for (const [minute, entry] of Object.entries(minutes)) {
      const drawings = entry.arrayValue.values || []
      drawings.forEach(({mapValue: {fields}}, index) => list.push({
        minute: Number(minute), index, at: fields.at.timestampValue,
        name: fields.name?.stringValue || "", place: fields.place?.stringValue || "",
        strokes: JSON.parse(fields.strokes.stringValue)
      }))
    }
  }
  return list.sort((a, b) => a.minute - b.minute)
}

async function unpublish(minute, index, at) {
  // Older review tabs send just the index. Pin the timestamp before retrying.
  let target = at
  await changeMinute(minute, drawings => {
    target ??= drawings[index]?.mapValue.fields.at.timestampValue
    const position = drawings.findIndex(entry => entry.mapValue.fields.at.timestampValue === target)
    if (position < 0) throw new Error("Already removed")
    drawings.splice(position, 1)
  })
}

const types = {".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf"}
http.createServer(async (req, res) => {
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, {"Content-Type": type, "Cache-Control": "no-store"})
    res.end(type === "application/json" ? JSON.stringify(body) : body)
  }
  try {
    const url = new URL(req.url, "http://localhost")
    const body = req.method === "POST" ? JSON.parse(await new Promise(done => {
      let data = ""; req.on("data", c => data += c); req.on("end", () => done(data || "{}"))
    })) : {}
    if (url.pathname === "/api/pending") return send(200, await queue("submissions"))
    if (url.pathname === "/api/rejected") return send(200, await queue("rejected"))
    if (url.pathname === "/api/published") return send(200, await published())
    if (url.pathname === "/api/approve" && req.method === "POST") { await approve(body.id, body); return send(200, {ok: true}) }
    if (url.pathname === "/api/reject" && req.method === "POST") { await move(body.id, "submissions", "rejected"); return send(200, {ok: true}) }
    if (url.pathname === "/api/restore" && req.method === "POST") { await move(body.id, "rejected", "submissions"); return send(200, {ok: true}) }
    if (url.pathname === "/api/unpublish" && req.method === "POST") { await unpublish(body.minute, body.index, body.at); return send(200, {ok: true}) }
    const file = url.pathname === "/" ? "review/index.html" : url.pathname.slice(1)
    if (!["review/index.html", "ink.js", "hands.js", "courier.ttf"].includes(file)) return send(404, "not found", "text/plain")
    send(200, await readFile(path.join(root, file)), types[path.extname(file)])
  } catch (error) {
    send(500, {error: error.message})
  }
}).listen(port, "127.0.0.1", () => console.log(`Review drawings at http://localhost:${port}`))
