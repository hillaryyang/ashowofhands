// Sends a visitor's drawing to the review queue in Firebase (project doodle-clock-hy).
// The rules there only let browsers add drawings, never read or change them, and
// this key only identifies the project, so it's safe to ship in the page.
const project = "doodle-clock-hy"
const key = "AIzaSyCKb3lnQub9WZ_RGgrw4RNYX9PcDzscSdE"
const database = `projects/${project}/databases/(default)/documents`
const dailyLimit = 100
let sentToday = {}
const visitorDate = new Intl.DateTimeFormat("en-US", {month:"short", day:"numeric", year:"numeric"})

export function setVisitorCredit(element, item) {
  const name = (item.name || "").trim()
  const author = document.createElement("span")
  author.className = "visitorName"
  author.textContent = name || "anonymous"
  author.title = author.textContent
  const date = document.createElement("span")
  date.textContent = " · " + visitorDate.format(new Date(item.date)).toLowerCase()
  element.replaceChildren(author, date)
}

export {drawingId} from "./ink.js?v=2"

// A drawing keeps one id, so sending it again after a dropped connection can't add it twice.
export async function submit(minute, strokes, by = {}, id = crypto.randomUUID?.() ?? Date.now().toString(36) + Math.random().toString(36).slice(2)) {
  const today = new Date().toISOString().slice(0, 10)
  if (sentToday.day !== today) sentToday = {day:today, count:0}
  try {
    const saved = JSON.parse(localStorage.getItem("everyone:sent"))
    if (saved?.day === today && saved.count > sentToday.count) sentToday.count = saved.count
  } catch { /* Storage can be disabled even when the connection works. */ }
  if (sentToday.count >= dailyLimit) throw new Error("daily limit")
  const text = JSON.stringify(strokes)
  if (text.length >= 60000) throw new Error("too big")
  const response = await fetch(`https://firestore.googleapis.com/v1/${database}:commit?key=${key}`, {
    method: "POST",
    headers: {"Content-Type": "application/json"},
    body: JSON.stringify({writes: [{
      update: {name: `${database}/submissions/${id}`, fields: {
        minute: {integerValue: String(minute)},
        strokes: {stringValue: text},
        // an optional first name and place, shown with the drawing once it's approved
        ...(by.name && {name: {stringValue: by.name.slice(0, 24)}}),
        ...(by.place && {place: {stringValue: by.place.slice(0, 40)}}),
      }},
      updateTransforms: [{fieldPath: "createdAt", setToServerValue: "REQUEST_TIME"}],
      currentDocument: {exists: false},
    }]}),
  })
  // 409: this drawing is already in the queue from an earlier try.
  if (!response.ok && response.status !== 409) throw new Error("queue refused " + response.status)
  sentToday.count++
  try { localStorage.setItem("everyone:sent", JSON.stringify(sentToday)) } catch { /* already sent */ }
  return id
}

// Approved visitor drawings, one public document per hour of the clock:
// {minutes: {"221": [{strokes, at}, …]}}. Resolves to {} when there are none.
export async function approvedHour(hour) {
  const response = await fetch(`https://firestore.googleapis.com/v1/${database}/public/hour-${hour}?key=${key}`)
  if (response.status === 404) return {}
  if (!response.ok) throw new Error("approved drawings unavailable " + response.status)
  return readDrawings(await response.json())
}

// One public read request for the gallery. Empty hours come back as "missing".
// The clock only needs gallery picks for hours with a pending submission.
export async function galleryDrawings({galleryOnlyHours} = {}) {
  const groups = galleryOnlyHours ? ["gallery"] : ["hour", "gallery"]
  const hourNumbers = galleryOnlyHours ?? Array.from({length:12}, (_, i) => i)
  const documents = groups.flatMap(group =>
    hourNumbers.map(hour => `${database}/public/${group}-${hour}`))
  const response = await fetch(`https://firestore.googleapis.com/v1/${database}:batchGet?key=${key}`, {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify({documents})
  })
  if (!response.ok) throw new Error("gallery unavailable " + response.status)
  const hours = {}, extras = {}
  for (const {found, error} of await response.json()) {
    if (error) throw new Error("gallery unavailable")
    if (found) Object.assign(found.name.includes("/public/hour-") ? hours : extras, readDrawings(found))
  }
  return {hours, extras}
}

function readDrawings(doc) {
  const minutes = {}
  for (const [minute, value] of Object.entries(doc.fields?.minutes?.mapValue?.fields || {})) {
    minutes[minute] = (value.arrayValue.values || []).map(entry => ({
      visitor: true,
      strokes: JSON.parse(entry.mapValue.fields.strokes.stringValue),
      date: entry.mapValue.fields.at.timestampValue,
      name: entry.mapValue.fields.name?.stringValue,
      place: entry.mapValue.fields.place?.stringValue,
    }))
  }
  return minutes
}

// Which minutes have approved visitor drawings, and how many each: {"221": 2, …}.
// One small read, so the page knows about them before fetching any drawings.
export async function approvedIndex() {
  const response = await fetch(`https://firestore.googleapis.com/v1/${database}/public/index?key=${key}`)
  if (response.status === 404) return {}
  if (!response.ok) throw new Error("approved index unavailable " + response.status)
  const doc = await response.json()
  return Object.fromEntries(Object.entries(doc.fields?.minutes?.mapValue?.fields || {})
    .map(([minute, value]) => [minute, Number(value.integerValue)]))
}
