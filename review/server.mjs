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
const base = `https://firestore.googleapis.com/v1/projects/${project}/databases/(default)/documents`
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
  if (!response.ok) throw new Error(`${method} ${url.replace(base, "")}: ${response.status} ${await response.text()}`)
  return response.json()
}

async function pending() {
  const list = []
  let pageToken = ""
  do {
    const page = await firestore("GET", `${base}/submissions?pageSize=300&orderBy=createdAt${pageToken && "&pageToken=" + pageToken}`)
    for (const doc of page?.documents || []) {
      list.push({
        id: doc.name.split("/").pop(),
        minute: Number(doc.fields.minute.integerValue),
        strokes: JSON.parse(doc.fields.strokes.stringValue),
        createdAt: doc.fields.createdAt?.timestampValue,
        name: doc.fields.name?.stringValue || "",
        place: doc.fields.place?.stringValue || "",
      })
    }
    pageToken = page?.nextPageToken || ""
  } while (pageToken)
  return list
}

// Approved drawings live in public/hour-0 … public/hour-11, as {minutes: {"221": [{strokes, at}, …]}}.
const hourOf = minute => Math.floor(minute / 60)
async function readHour(hour) {
  const doc = await firestore("GET", `${base}/public/hour-${hour}`)
  const minutes = {}
  for (const [minute, value] of Object.entries(doc?.fields?.minutes?.mapValue?.fields || {})) {
    minutes[minute] = (value.arrayValue.values || []).map(entry => ({
      strokes: entry.mapValue.fields.strokes.stringValue,
      at: entry.mapValue.fields.at.timestampValue,
      name: entry.mapValue.fields.name?.stringValue || "",
      place: entry.mapValue.fields.place?.stringValue || "",
    }))
  }
  return minutes
}
async function writeHour(hour, minutes) {
  const fields = {minutes: {mapValue: {fields: Object.fromEntries(Object.entries(minutes)
    .filter(([, drawings]) => drawings.length)
    .map(([minute, drawings]) => [minute, {arrayValue: {values: drawings.map(d => ({mapValue: {fields: {
      strokes: {stringValue: d.strokes}, at: {timestampValue: d.at},
      ...(d.name && {name: {stringValue: d.name}}), ...(d.place && {place: {stringValue: d.place}}),
    }}}))}}]))}}}
  if (JSON.stringify(fields).length > hourCap) throw new Error("This hour is full; remove a published drawing first.")
  await firestore("PATCH", `${base}/public/hour-${hour}`, {fields})
}

// `edits` carries the name and place as you left them on the review page, so you can fix
// or blank them before they go on the clock.
// public/index lists which minutes have approved drawings and how many, so the site can
// learn that in one small read. Keep it in step with the hour documents.
async function syncIndex(hour, minutes) {
  const doc = await firestore("GET", `${base}/public/index`)
  const counts = Object.fromEntries(Object.entries(doc?.fields?.minutes?.mapValue?.fields || {}).map(([m, v]) => [m, Number(v.integerValue)]))
  for (let m = hour*60; m < hour*60 + 60; m++) delete counts[m]
  for (const [m, drawings] of Object.entries(minutes)) if (drawings.length) counts[m] = drawings.length
  await firestore("PATCH", `${base}/public/index`, {fields: {minutes: {mapValue: {fields:
    Object.fromEntries(Object.entries(counts).map(([m, n]) => [m, {integerValue: String(n)}]))}}}})
}

async function approve(id, edits = {}) {
  const doc = await firestore("GET", `${base}/submissions/${id}`)
  if (!doc) throw new Error("Already handled")
  const minute = Number(doc.fields.minute.integerValue)
  const minutes = await readHour(hourOf(minute))
  const tidy = (value, max) => String(value ?? "").trim().slice(0, max)
  ;(minutes[minute] ??= []).push({
    strokes: doc.fields.strokes.stringValue, at: doc.fields.createdAt.timestampValue,
    name: tidy(edits.name ?? doc.fields.name?.stringValue, 24), place: tidy(edits.place ?? doc.fields.place?.stringValue, 40),
  })
  await writeHour(hourOf(minute), minutes)
  await syncIndex(hourOf(minute), minutes)
  await firestore("DELETE", `${base}/submissions/${id}`)
}

async function published() {
  const list = []
  for (let hour = 0; hour < 12; hour++) {
    for (const [minute, drawings] of Object.entries(await readHour(hour))) {
      drawings.forEach((d, index) => list.push({minute: Number(minute), index, at: d.at, name: d.name, place: d.place, strokes: JSON.parse(d.strokes)}))
    }
  }
  return list.sort((a, b) => a.minute - b.minute)
}

async function unpublish(minute, index) {
  const minutes = await readHour(hourOf(minute))
  minutes[minute]?.splice(index, 1)
  await writeHour(hourOf(minute), minutes)
  await syncIndex(hourOf(minute), minutes)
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
    if (url.pathname === "/api/pending") return send(200, await pending())
    if (url.pathname === "/api/published") return send(200, await published())
    if (url.pathname === "/api/approve" && req.method === "POST") { await approve(body.id, body); return send(200, {ok: true}) }
    if (url.pathname === "/api/reject" && req.method === "POST") { await firestore("DELETE", `${base}/submissions/${body.id}`); return send(200, {ok: true}) }
    if (url.pathname === "/api/unpublish" && req.method === "POST") { await unpublish(body.minute, body.index); return send(200, {ok: true}) }
    const file = url.pathname === "/" ? "review/index.html" : url.pathname.slice(1)
    if (!["review/index.html", "ink.js", "courier.ttf"].includes(file)) return send(404, "not found", "text/plain")
    send(200, await readFile(path.join(root, file)), types[path.extname(file)])
  } catch (error) {
    send(500, {error: error.message})
  }
}).listen(port, "127.0.0.1", () => console.log(`Review drawings at http://localhost:${port}`))
