// Private review page for visitor drawings. Run on your Mac:  node review/server.mjs
// It uses your Firebase CLI login (firebase login), listens only on this computer,
// and never ships to the website.
import http from "node:http"
import {readFile} from "node:fs/promises"
import {execFile} from "node:child_process"
import {homedir} from "node:os"
import path from "node:path"
import {fileURLToPath} from "node:url"
import {reviewStore, reads, changes} from "./data.js"

const root = path.dirname(path.dirname(fileURLToPath(import.meta.url)))
const port = Number(process.env.PORT || 8732)
const originals = Object.keys(JSON.parse(await readFile(path.join(root, "minutes.json"), "utf8"))).map(Number)

// Concurrent reads of the queue, index and hours share one CLI token refresh.
let readingToken
function token() {
  return readingToken ??= readToken().finally(() => { readingToken = null })
}

async function readToken() {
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

// The same reads and writes the signed-in page on the site makes, here with the CLI login.
const store = reviewStore({token, originals: async () => originals, host: process.env.FIRESTORE_HOST})

const types = {".svg": "image/svg+xml", ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".ttf": "font/ttf", ".json": "application/json"}
http.createServer(async (req, res) => {
  const send = (status, body, type = "application/json") => {
    res.writeHead(status, {"Content-Type": type, "Cache-Control": "no-store"})
    res.end(type === "application/json" ? JSON.stringify(body) : body)
  }
  try {
    const url = new URL(req.url, "http://localhost")
    if (req.method === "POST" && req.headers.origin && req.headers.origin !== "http://" + req.headers.host) {
      return send(403, {error: "Open the local review page to make changes."})
    }
    const body = req.method === "POST" ? JSON.parse(await new Promise(done => {
      let data = ""; req.on("data", c => data += c); req.on("end", () => done(data || "{}"))
    })) : {}
    const call = url.pathname.startsWith("/api/") && url.pathname.slice(5)
    if (reads.includes(call) || (changes.includes(call) && req.method === "POST")) return send(200, await store(call, body))
    if (url.pathname === "/") { res.writeHead(302, {Location: "/review/"}); return res.end() }
    const file = url.pathname === "/review/" ? "review/index.html" : url.pathname.slice(1)
    if (!["review/index.html", "review/focus.css", "review/focus.js", "review/data.js", "review/signin.js", "favicon.svg", "ink.js", "hands.js", "courier.ttf", "minutes.json"].includes(file)) return send(404, "not found", "text/plain")
    const contents = await readFile(path.join(root, file))
    res.writeHead(200, {"Content-Type": types[path.extname(file)], "Cache-Control": "no-store"})
    res.end(contents)
  } catch (error) {
    send(500, {error: error.message})
  }
}).listen(port, "127.0.0.1", () => console.log(`Review drawings at http://localhost:${port}`))
