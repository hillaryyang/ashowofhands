import {paint, drawingId} from "../ink.js?v=2"
import {readHands, readLoosely, reviewDial} from "../hands.js"

const get = id => document.getElementById(id)
const tabs = [...document.querySelectorAll("[data-view]")]
const names = Object.fromEntries(tabs.map(tab => [tab.dataset.view, tab.textContent]))
const label = m => (Math.floor(m / 60) || 12) + ":" + String(m % 60).padStart(2, "0")
const when = iso => iso ? new Date(iso).toLocaleString([], {month:"short",day:"numeric",hour:"numeric",minute:"2-digit"}) : ""
const date = item => item.rejectedAt || item.createdAt || item.at || ""
const age = item => {
  const minutes = Math.floor((Date.now() - Date.parse(date(item))) / 60000)
  if (minutes < 1) return "just now"
  if (minutes < 60) return minutes + "m ago"
  if (minutes < 1440) return Math.floor(minutes / 60) + "h ago"
  return when(date(item)).split(",")[0]
}

// A first guess: how far each hand is from the minute asked for. The site's own checker
// goes first. It is strict, so a forgiving read that ignores numbers, arrowheads and
// off-center hands gets a second go. A hint only.
function verdict(item) {
  let strict, loose
  try { strict = readHands(item.strokes, item.minute); loose = readLoosely(item.strokes, item.minute) }
  catch { return ["unread", "couldn't check this one", ""] }
  const describe = r => {
    const minutes = Math.round(r.minuteOff / 6)
    // The hour hand moves 30° an hour, so say how far off it is in plain words.
    const hour = r.hourOff < 10 ? "fine" : r.hourOff <= 25 ? "a bit off" : "on the wrong number"
    return [minutes, `minute hand ${minutes ? minutes + " min off" : "spot on"} · hour hand ${hour}`]
  }
  if (strict.matches) {
    const [minutes, detail] = describe(strict)
    // Close enough to count, but say the time it actually shows.
    if (strict.minute !== item.minute) return ["good", `looks right · reads ${label(strict.minute)}`, detail]
    return ["good", minutes ? `looks right · ${minutes} min off` : "looks right", detail]
  }
  if (loose.matches) {
    const [minutes, detail] = describe(loose)
    return ["good", minutes ? `probably right · ${minutes} min off` : "probably right", detail]
  }
  if (strict.swapped) return ["swapped", "hands swapped (the long one is the hour)", describe(strict)[1]]
  if (!strict.unread) return ["off", `off · reads ${label(strict.minute)}`, describe(strict)[1]]
  if (!loose.unread) return ["off", "off", describe(loose)[1]]
  if (loose.unread === "face") return ["unread", "no circle found", ""]
  return ["unread", "can't read the hands", ""]
}

// A drawing that misses the minute it was asked for can still be a clear clock for another
// one. It only counts when the site's own checker would accept it for that minute.
function otherMinute(item) {
  if (item.other !== undefined) return item.other
  item.other = null
  try {
    const first = readHands(item.strokes, item.minute)
    if (!first.unread && !first.matches && first.minute !== item.minute) {
      const again = readHands(item.strokes, first.minute)
      if (again.matches && again.minute === first.minute) item.other = first.minute
    }
  } catch { /* unreadable: nothing to offer */ }
  return item.other
}

// The time a drawing shows when that isn't the minute it has: another minute altogether,
// or the minute next door on one that is close enough to count.
function shownMinute(item) {
  if (item.shows !== undefined) return item.shows
  item.shows = otherMinute(item)
  try {
    const read = readHands(item.strokes, item.minute)
    if (item.shows === null && read.matches && read.minute !== item.minute) item.shows = read.minute
  } catch { /* unreadable */ }
  return item.shows
}

let pending = [], archive = [], published = null
let originals = new Set(), counts = {}
let view = "check", list = [], selected = null
let saving = false, ready = false, refreshing = false, revision = 0, animation
const drafts = new Map(), history = []
const waiting = () => view === "check" || view === "rest"
const isGap = item => !originals.has(item.minute) && !counts[item.minute]
const assessment = item => item.assessment ??= verdict(item)
const section = item => assessment(item)[0] === "good" ? "check" : "rest"
const key = item => item.id ?? [item.minute, item.at, item.index].join("/")
const savedName = item => item.galleryName ?? item.name
const displayName = item => drafts.get(key(item)) ?? savedName(item)

// Approval copies createdAt to at. Unlike the queue id, name or clock minute,
// this timestamp follows a sketch through approval, undo and moves.
const favoriteKey = "clock:review:favorites"
const submitted = item => item.createdAt || item.at
function readFavorites() {
  return new Set(JSON.parse(localStorage.getItem(favoriteKey) || "[]"))
}
let favorites = new Set()
try { favorites = readFavorites() } catch {}
const starred = item => favorites.has(submitted(item))
const needsPublished = () => view === "published" || (view === "favorites" && favorites.size > 0)
const sourceView = item => item.at ? "published" : archive.includes(item) ? "archive" : section(item)

function setFavorite(item, value) {
  if (!submitted(item)) return
  try {
    const updated = readFavorites()
    if (value) updated.add(submitted(item))
    else updated.delete(submitted(item))
    localStorage.setItem(favoriteKey, JSON.stringify([...updated]))
    favorites = updated
  } catch {
    notice("couldn’t save favorites · check your browser storage")
  }
}

function toggleFavorite() {
  const item = current()
  if (!item || saving) return
  setFavorite(item, !starred(item))
  if (view === "favorites") {
    const index = list.indexOf(item)
    const next = list[index + 1] || list[index - 1]
    return render(!starred(item) && next ? key(next) : selected)
  }
  // Leave the rest of the thumbnails and the scroll position alone.
  get("queue").querySelector(".chosen").classList.toggle("starred", starred(item))
  updateCounts()
  showFavorite(item)
}

function showFavorite(item) {
  get("favorite").setAttribute("aria-pressed", starred(item))
  get("favorite").disabled = !submitted(item)
  get("favorite").title = starred(item) ? "Remove from favorites (F)" : "Add to favorites (F)"
}

window.addEventListener("storage", event => {
  if (event.key !== favoriteKey && event.key !== null) return
  try { favorites = readFavorites() } catch { return }
  render()
  if (ready && needsPublished() && !published) refresh()
})

// The time typed in the box, as a minute of the clock: 9:54, 9.54 and 954 all work.
function typedMinute() {
  const parts = /^(\d{1,2})[:. ]?(\d{2})$/.exec(get("as").value.trim())
  if (!parts) return null
  const hour = Number(parts[1]), minute = Number(parts[2])
  return hour < 1 || hour > 12 || minute > 59 ? null : hour % 12 * 60 + minute
}
// What publishing at a minute would do there. A visitor's drawing shows in place of Google's.
const standing = minute => counts[minute] ? "joins " + counts[minute] + " visitor drawing" + (counts[minute] > 1 ? "s" : "")
  : originals.has(minute) ? "replaces the Google drawing" : "fills a gap"

// Same dial proportions as the drawing hint. The SVG and ink canvas both
// fit a centered square, so the reference stays put while the ink replays.
for (let hour = 1; hour <= 12; hour++) {
  const angle = hour * Math.PI / 6
  const tick = document.createElementNS("http://www.w3.org/2000/svg", "path")
  tick.setAttribute("d", "M0 -205V-213")
  tick.setAttribute("stroke", "#999")
  tick.setAttribute("stroke-width", "2")
  tick.setAttribute("transform", `rotate(${hour * 30})`)
  const number = document.createElementNS(tick.namespaceURI, "text")
  number.setAttribute("x", 233 * Math.sin(angle))
  number.setAttribute("y", -233 * Math.cos(angle))
  number.textContent = hour
  get("numbers").append(tick, number)
}

let overlay = true
function placeGuide(item, frame) {
  get("guide").toggleAttribute("hidden", !overlay || !frame)
  get("overlay").disabled = get("blue").disabled = get("green").disabled = !frame
  if (!frame) return
  const dial = reviewDial(item.strokes)
  // Leave a band outside the ink for the numbers. Apply the same reduction
  // to the hand joint's offset so its position still matches the canvas.
  const inset = .85
  get("drawing").style.setProperty("--ink-scale", inset)
  const scale = frame.scale * inset * 500 / get("clock").width
  const x = dial ? 250 + (dial.center.x - frame.centerX) * scale : 250
  const y = dial ? 250 + (dial.center.y - frame.centerY) * scale : 250
  // Leave room for all twelve labels, including on unusually skewed clocks.
  const fit = Math.min(x, y, 500 - x, 500 - y) / 250
  const size = dial ? Math.min(fit, dial.radius * scale / 190) : 1
  get("dial").setAttribute("transform", `translate(${x} ${y}) scale(${size})`)
  get("hourHand").setAttribute("transform", `rotate(${item.minute * .5})`)
  get("minuteHand").setAttribute("transform", `rotate(${item.minute % 60 * 6})`)
  offerTime()
}

// The box holds another time for this drawing: the one it reads as, or one you type.
// Green hands show that time beside the blue ones, and a line says what is there now.
function offerTime() {
  const item = current()
  if (!item) return
  const minute = view !== "favorites" && !item.inGallery && item.strokes.length ? typedMinute() : null
  const moving = view === "published"
  const usable = minute !== null && !(moving && minute === item.minute)
  // Preview even the original time, whether or not the drawing can move there.
  get("otherHands").toggleAttribute("hidden", !hands.green || minute === null)
  if (minute !== null) {
    get("otherHour").setAttribute("transform", `rotate(${minute * .5})`)
    get("otherMinute").setAttribute("transform", `rotate(${minute % 60 * 6})`)
  }
  get("rematch").disabled = !usable
  get("other").textContent = (moving ? "move to " : "publish as ") + (usable ? label(minute) : "…")
  get("otherNote").hidden = !usable
  if (usable) get("otherNote").textContent = (minute === shownMinute(item) ? "reads as " : "") + label(minute) + " · " + standing(minute)
}

// The blue hands (the time asked for) and the green ones (the other time) each have their
// own switch, kept as you move through the drawings.
const hands = {blue: true, green: true}
function toggleHands(color) {
  if (!current()?.strokes.length) return
  hands[color] = !hands[color]
  get(color).setAttribute("aria-pressed", hands[color])
  get(color).firstChild.textContent = (hands[color] ? "hide " : "show ") + color + " "
  get("askedHands").toggleAttribute("hidden", !hands.blue)
  offerTime()
}

function toggleOverlay() {
  if (!current()?.strokes.length) return
  overlay = !overlay
  get("guide").toggleAttribute("hidden", !overlay)
  get("overlay").setAttribute("aria-pressed", overlay)
  get("overlay").firstChild.textContent = overlay ? "hide overlay " : "show overlay "
}

// Snapshot the previous visit once. Polling and switching tabs must not clear the dots.
const seenKey = "clock:review:previous"
let previous = new Set()
try { previous = new Set(JSON.parse(localStorage.getItem(seenKey) || "[]")) } catch {}
const fresh = item => !previous.has(item.id)
function rememberVisit() {
  try { localStorage.setItem(seenKey, JSON.stringify(pending.map(item => item.id))) } catch {}
}

// On your Mac the review server answers with its own Firebase login. Anywhere else
// (your phone) the page signs you in with Google and reads and writes as you.
const params = new URLSearchParams(location.search)
const onMac = ["localhost","127.0.0.1"].includes(location.hostname) && !params.has("signin")
let google
async function request(path, body) {
  if (google) {
    try { return await google.request(path, body) }
    catch (error) {
      if (error.code === "PERMISSION_DENIED") throw new Error("This Google account can’t review drawings")
      throw error
    }
  }
  const response = await fetch("../api/" + path, body ? {
    method:"POST", headers:{"Content-Type":"application/json"}, body:JSON.stringify(body)
  } : {})
  const data = await response.json()
  if (!response.ok) throw new Error(data.error || "Couldn’t load drawings")
  return data
}

// Away from the Mac, nothing loads until you've signed in.
async function enter() {
  let user
  if (!onMac) {
    get("refresh").hidden = true
    try {
      google = await import("./signin.js")
      user = await google.account()
    } catch {
      get("waiting").textContent = "offline"
      get("reason").textContent = "couldn’t load sign-in. reload to try again."
      return
    }
    get("refresh").hidden = !user
  }
  get("signout").hidden = !user
  if (!google || user) return refresh()
  get("reason").textContent = "sign in to review drawings"
  get("waiting").textContent = "signed out"
  const button = get("nextView")
  button.hidden = false
  button.textContent = "sign in with Google"
  button.onclick = async () => {
    notice()
    try { await google.signIn() }
    catch (error) {
      if (error.code === "auth/popup-closed-by-user") return
      if (error.code === "auth/configuration-not-found") return notice("Google sign-in isn’t set up yet. Review on your Mac for now.")
      return notice("Couldn’t sign in · " + (error.code || error.message))
    }
    button.hidden = true
    get("reason").textContent = "loading..."
    enter()
  }
}
function notice(text = "") {
  get("notice").textContent = text
  get("notice").hidden = !text
}

// Ignore a read that started before a moderation action. Keep the current sketch
// selected even when a newer one arrives at the top of the list.
async function refresh(quiet = false) {
  if (saving || refreshing) return
  const version = revision
  refreshing = true
  get("refresh").disabled = true
  if (!quiet) get("refresh").textContent = "refreshing…"
  try {
    if (quiet) {
      const latest = await request("latest")
      if (version !== revision || (latest ? pending.some(item => item.id === latest) : !pending.length)) return
    }
    const [incoming, coverage, rejected, live] = await Promise.all([
      request("pending"), request("coverage"),
      quiet ? archive : request("rejected"),
      needsPublished() ? request("published") : null
    ])
    if (version !== revision) return
    const cached = new Map(pending.map(item => [item.id,item]))
    pending = incoming.map(item => cached.get(item.id)?.name === item.name ? cached.get(item.id) : item)
    originals = new Set(coverage.originals)
    counts = coverage.counts
    archive = rejected
    published = live
    rememberVisit()
    notice()
    if (!ready && pending.length && pending.every(item => section(item) === "rest")) view = "rest"
    ready = true
    render()
  } catch (error) {
    if (version !== revision) return
    notice(error.message + " · try refreshing")
    if (!ready) get("reason").textContent = "couldn’t load the queue"
  } finally {
    refreshing = false
    get("refresh").disabled = false
    get("refresh").textContent = "refresh"
    if (ready && needsPublished() && !published && !get("notice").textContent && !saving) refresh()
  }
}

function updateCounts() {
  const total = pending.filter(fresh).length
  const filled = new Set(originals)
  for (const [minute,count] of Object.entries(counts)) if (count > 0) filled.add(Number(minute))
  get("coverage").textContent = filled.size + " / 720 filled"
  get("bar").style.width = filled.size / 7.2 + "%"
  get("waiting").textContent = pending.length + " waiting"
  get("new").textContent = total + " new"
  get("new").classList.toggle("active", get("fresh").checked)
  get("new").setAttribute("aria-pressed",get("fresh").checked)
  document.title = (total ? "(" + total + ") " : "") + "review · a show of hands"
  for (const tab of tabs) {
    const id = tab.dataset.view
    const group = pending.filter(item => section(item) === id)
    const count = id === "published" ? Object.values(counts).reduce((a,b) => a+b,0)
      : id === "favorites" ? favorites.size : id === "archive" ? archive.length : group.length
    tab.textContent = names[id] + " " + count
    if (id === "check" || id === "rest") {
      const badge = document.createElement("span")
      badge.className = "small blue"
      badge.textContent = "· " + group.filter(fresh).length + " new"
      tab.append(badge)
    }
    const active = view === id && !get("fresh").checked
    tab.classList.toggle("sel", active)
    tab.setAttribute("aria-pressed", active)
  }
}

function filtered() {
  const query = get("search").value.trim().toLowerCase()
  const source = view === "favorites" ? [...pending, ...archive, ...(published || [])].filter(starred)
    : waiting() ? pending : view === "archive" ? archive : published || []
  const order = get("sort").value
  return source.filter(item => {
    if (waiting() && (get("fresh").checked ? !fresh(item) : section(item) !== view)) return false
    if (get("gaps").checked && !isGap(item)) return false
    if (get("others").checked && otherMinute(item) === null) return false
    return !query || label(item.minute).includes(query) || savedName(item).toLowerCase().includes(query)
  }).sort((a,b) => order === "clock" ? a.minute - b.minute :
    date(a).localeCompare(date(b)) * (order === "oldest" ? 1 : -1))
}

function row(item) {
  const button = document.createElement("button")
  button.className = "item"
  button.innerHTML = '<span class="dot"></span><canvas width="120" height="120"></canvas>' +
    '<span class="who"><strong></strong><span class="small muted"></span></span>' +
    '<span class="when small muted"><span></span><div class="small"></div></span>'
  button.querySelector(".dot").classList.toggle("off", !waiting() || !fresh(item))
  button.querySelector("strong").textContent = label(item.minute)
  button.classList.toggle("starred", starred(item))
  button.querySelector(".who span").textContent = displayName(item) || "anonymous"
  button.querySelector(".when span").textContent = view === "favorites" ? names[sourceView(item)] : age(item)
  const [kind, word] = assessment(item)
  const hint = button.querySelector(".when div")
  // While waiting, a drawing that is probably right for its own minute says so first.
  const other = kind === "good" && waiting() ? null : otherMinute(item)
  hint.textContent = item.inGallery ? "gallery only" : other === null ? word.split(" · ")[0].split(" (")[0] : "reads " + label(other)
  hint.classList.add(item.inGallery ? "blue" : kind === "good" ? "good" : kind === "unread" ? "muted" : "bad")
  button.title = when(item.createdAt || item.at) + (item.rejectedAt ? " · rejected " + when(item.rejectedAt) : "")
  paint(button.querySelector("canvas"),item.strokes)
  button.onclick = () => select(item)
  return button
}

function render(preferred = selected) {
  if (!ready) return
  updateCounts()
  list = filtered()
  get("work").hidden = !list.length
  get("empty").hidden = !!list.length
  get("decisionKeys").hidden = !waiting()
  for (const id of ["fresh","gaps"]) get(id).parentElement.hidden = !waiting()
  const queue = get("queue")
  queue.replaceChildren(...list.map(row))
  if (!list.length) {
    selected = null
    cancelAnimationFrame(animation)
    const loading = needsPublished() && !published
    const filtered = get("search").value || get("fresh").checked || get("gaps").checked || get("others").checked
    const other = view === "check" ? "rest" : "check"
    const more = pending.some(item => section(item) === other)
    get("reason").textContent = loading ? "loading..." : filtered ? "no matching drawings"
      : view === "favorites" ? "star a drawing with ☆ or press F to save it here"
      : !waiting() ? "nothing here yet" : more ? "nothing left in “" + names[view] + "”" : "all caught up :)"
    const next = get("nextView")
    next.hidden = loading || (!filtered && !more && waiting())
    const target = filtered ? view : more ? other : "check"
    next.textContent = filtered ? "clear filters" : "go to “" + names[target] + "” →"
    next.onclick = () => navigate(target)
    return
  }
  select(list.find(item => key(item) === preferred) || list[0])
}

function select(item) {
  if (!item) return
  const index = list.indexOf(item)
  const changed = selected !== key(item)
  selected = key(item)
  const queue = get("queue")
  const old = queue.querySelector(".chosen")
  old?.classList.remove("chosen")
  old?.removeAttribute("aria-current")
  const active = queue.children[index]
  active.classList.add("chosen")
  active.setAttribute("aria-current","true")
  active.scrollIntoView({block:"nearest", inline:"nearest", container:"nearest"})
  get("position").textContent = (index+1) + " / " + list.length
  get("prev").disabled = index === 0
  get("next").disabled = index === list.length - 1
  get("skip").disabled = list.length === 1
  get("time").textContent = label(item.minute)
  showFavorite(item)
  get("gap").textContent = item.inGallery ? "gallery only" : waiting() ? isGap(item) ? "fills a gap" : "already filled" : ""
  get("clock").hidden = !item.strokes.length
  get("invalid").hidden = !!item.strokes.length
  get("approve").disabled = !item.strokes.length
  get("replay").disabled = !item.strokes.length
  if (changed) {
    cancelAnimationFrame(animation)
    // Start from the time it reads as, when that isn't the minute it has.
    const other = item.strokes.length ? shownMinute(item) : null
    get("as").value = other === null ? "" : label(other)
    const frame = paint(get("clock"), item.strokes)
    placeGuide(item, frame)
    get("detail").hidden = true
  }
  if (changed || document.activeElement !== get("name")) get("name").value = displayName(item)
  get("saveName").hidden = get("name").value === savedName(item)
  const inFavorites = view === "favorites"
  get("openSource").hidden = !inFavorites
  if (inFavorites) get("openSource").textContent = "open in “" + names[sourceView(item)] + "” →"
  get("asTime").hidden = inFavorites || !!item.inGallery
  for (const id of ["approve","reject","skip"]) get(id).hidden = !waiting()
  get("gallery").hidden = !(waiting() || view === "archive") || !!item.inGallery
  get("gallery").disabled = !item.strokes.length
  get("remove-gallery").hidden = view !== "archive" || !item.inGallery
  get("restore").hidden = view !== "archive" || !!item.inGallery
  get("as").disabled = !item.strokes.length
  offerTime()
  get("see").hidden = get("unpublish").hidden = view !== "published"
  if (view === "published") {
    get("see").href = "https://hillaryyang.github.io/ashowofhands/?at=" + label(item.minute) + "&drawing=" + drawingId(item)
  }
  const [kind, word, detail] = assessment(item)
  get("verdict").className = "link " + (kind === "good" ? "good" : kind === "unread" ? "muted" : "bad")
  get("verdict").textContent = word + (get("detail").hidden ? " +" : " −")
  get("verdict").setAttribute("aria-expanded", !get("detail").hidden)
  get("detail").textContent = [detail, when(item.createdAt || item.at), item.rejectedAt && "rejected " + when(item.rejectedAt)].filter(Boolean).join(" · ")
}

function current() { return list.find(item => key(item) === selected) }
function step(direction) { select(list[list.indexOf(current())+direction]) }
function navigate(target, onlyNew = false, preferred = null) {
  if (saving || !ready) return
  showView(target, onlyNew, preferred)
}

function showView(target, onlyNew, preferred) {
  view = target
  get("fresh").checked = onlyNew
  get("gaps").checked = get("others").checked = false
  get("search").value = ""
  get("sort").value = view === "published" ? "clock" : "newest"
  selected = null
  render(preferred)
  if (needsPublished() && !published) refresh()
}

function replay() {
  const strokes = current()?.strokes
  if (!strokes?.length) return
  cancelAnimationFrame(animation)
  const last = strokes.at(-1)[2].at(-1) || 1
  const duration = Math.min(2200, Math.max(600, last * .5))
  const start = performance.now()
  function frame(now) {
    const progress = (now - start) / duration
    paint(get("clock"), strokes, progress >= 1 ? Infinity : last * progress)
    if (progress < 1) animation = requestAnimationFrame(frame)
  }
  animation = requestAnimationFrame(frame)
}

// Commit first. Only move the selection or change counts after the server confirms.
async function act(action) {
  if (saving || !ready) return
  if (view === "favorites" && action !== "undo" && action !== "rename") return
  const undo = action === "undo"
  const last = history.at(-1)
  const item = undo ? last?.item : current()
  const galleryAction = action === "gallery" || action === "remove-gallery"
  if (!item || (!undo && !waiting() && !galleryAction && !["restore","unpublish","rematch","rename"].includes(action))) return
  if (!undo && item.inGallery && action !== "remove-gallery" && action !== "rename") return
  if (action === "rename" && get("saveName").hidden) return get("name").blur()
  if (action === "gallery" && (!item.strokes.length || (!waiting() && view !== "archive"))) return
  if (action === "remove-gallery" && (view !== "archive" || !item.inGallery)) return
  if (action === "gallery" && !confirm("Show this drawing publicly in the gallery only? It won’t tell time on the clock.")) return
  const typed = action === "rematch" ? typedMinute() : null
  const moving = action === "rematch" && view === "published"
  if (action === "rematch" && (typed === null || !item.strokes.length || (moving && typed === item.minute))) return
  // The minute it is published at, and whether it came out of the archive.
  const minute = undo ? last.minute ?? item.minute : action === "rematch" ? typed : item.minute
  const archived = undo ? !!last.archived : action === "rematch" && view === "archive"
  if (action === "approve" && !item.strokes.length) return
  if (action === "unpublish" && !confirm("Remove this " + label(item.minute) + " drawing from the clock and return it to your review queue?")) return
  const index = list.indexOf(item)
  const next = list[index+1] || list[index-1]
  const state = {view, fresh:get("fresh").checked, gaps:get("gaps").checked, others:get("others").checked,
    search:get("search").value, sort:get("sort").value}
  const path = undo ? (last.action === "approve" || last.action === "rematch" ? "undo-approve" : "restore")
    : moving ? "move" : action === "rematch" ? "approve" : action === "unpublish" ? "requeue" : action
  const body = path === "undo-approve" ? {receipt:last.receipt} :
    path === "gallery" ? {id:item.id, name:get("name").value, from:waiting() ? "submissions" : "rejected"} :
    path === "rename" ? {id:item.id, minute:item.minute, at:item.at, previous:savedName(item), name:get("name").value,
      from:item.at ? "published" : item.inGallery ? "gallery" : archive.includes(item) ? "rejected" : "submissions"} :
    path === "requeue" ? {minute:item.minute,at:item.at} :
    moving ? {minute:item.minute, at:item.at, to:minute} :
    action === "rematch" ? {id:item.id, name:get("name").value, place:"",
      minute, from:archived ? "rejected" : "submissions"} :
    path === "approve" ? {id:item.id,name:get("name").value,place:""} : {id:item.id}
  saving = true
  revision++
  notice()
  for (const el of document.querySelectorAll("main,nav,.toolbar,.title")) el.inert = true
  get("undo").disabled = true
  get("message").textContent = "saving…"
  let message
  try {
    const result = await request(path,body)
    if (path === "rename") {
      if (item.inGallery) item.galleryName = result.name
      else item.name = result.name
      drafts.delete(key(item))
      get("name").blur()
      message = result.name ? "name saved" : "name cleared"
      render(key(item))
      return
    }
    if (path === "requeue") {
      const restored = {...result, minute, createdAt:item.at, strokes:item.strokes}
      if (drafts.has(key(item))) drafts.set(restored.id, drafts.get(key(item)))
      drafts.delete(key(item))
      pending.push(restored)
      previous.add(restored.id)
      counts[minute] = Math.max(0, (counts[minute] || 0) - 1)
      published = null
      history.length = 0
      rememberVisit()
      message = label(minute) + " returned to review"
      showView(section(restored), false, restored.id)
      return
    }
    if (galleryAction) {
      drafts.delete(key(item))
      pending = pending.filter(entry => entry.id !== item.id)
      archive = archive.filter(entry => entry.id !== item.id)
      archive.push({...item, inGallery:result.inGallery, galleryName:result.galleryName, rejectedAt:result.rejectedAt})
      // An older undo for this same sketch mustn't put it back in the queue.
      for (let i = history.length - 1; i >= 0; i--) {
        if (history[i].item.id === item.id) history.splice(i, 1)
      }
    } else if (undo) {
      history.pop()
      view = last.state.view
      for (const id of ["fresh","gaps","others"]) get(id).checked = !!last.state[id]
      for (const id of ["search","sort"]) get(id).value = last.state[id]
    } else if (waiting() || (action === "rematch" && !moving)) {
      history.push({item, action, receipt:result.receipt, state, minute, archived})
      if (history.length > 100) history.shift()
      pending = pending.filter(entry => entry.id !== item.id)
      if (archived) archive = archive.filter(entry => entry.id !== item.id)
    }
    if (path === "approve" || path === "undo-approve") {
      counts[minute] = Math.max(0, (counts[minute] || 0) + (path === "approve" ? 1 : -1))
      published = null
    }
    if (moving) {
      counts[item.minute] = Math.max(0, (counts[item.minute] || 0) - 1)
      counts[minute] = (counts[minute] || 0) + 1
      published = null
    }
    if (path === "reject") archive.push({...item,rejectedAt:new Date().toISOString()})
    if (path === "undo-approve" && archived) archive.push(item) // back where it was
    else if (path === "restore" || path === "undo-approve") {
      archive = archive.filter(entry => entry.id !== item.id)
      pending.push({...item, rejectedAt:undefined})
      if (!undo) previous.add(item.id)
    }
    if (action === "restore" || moving) history.length = 0
    if (action === "restore") drafts.delete(item.id)
    rememberVisit()
    const verb = {approve:"approved", reject:"archived", restore:"put back", undo:"restored",
      gallery:"added to gallery only", "remove-gallery":"removed from gallery"}
    message = moving ? label(item.minute) + " moved to " + label(minute)
      : action === "rematch" ? label(item.minute) + " published as " + label(minute) : label(item.minute) + " " + verb[action]
    render(undo ? key(item) : next ? key(next) : null)
  } catch (error) {
    notice(error.message + " · refresh to check the queue")
  } finally {
    saving = false
    for (const el of document.querySelectorAll("main,nav,.toolbar,.title")) el.inert = false
    get("undo").disabled = false
    get("undo").hidden = !history.length
    get("legend").hidden = !!message
    get("message").textContent = message || "new since last visit"
    if (view === "published" && !published) refresh()
  }
}

get("signout").onclick = async () => { await google.leave(); location.reload() }
for (const tab of tabs) tab.onclick = () => navigate(tab.dataset.view)
get("new").onclick = () => navigate("check", !get("fresh").checked)
get("prev").onclick = () => step(-1)
get("next").onclick = () => step(1)
get("skip").onclick = () => select(list[(list.indexOf(current())+1)%list.length])
get("refresh").onclick = () => refresh()
get("favorite").onclick = toggleFavorite
get("openSource").onclick = () => navigate(sourceView(current()), false, key(current()))
get("replay").onclick = get("drawing").onclick = replay
get("overlay").onclick = toggleOverlay
get("blue").onclick = () => toggleHands("blue")
get("green").onclick = () => toggleHands("green")
get("verdict").onclick = () => {
  get("detail").hidden = !get("detail").hidden
  select(current())
}
get("saveName").onclick = () => act("rename")
get("name").onfocus = () => get("name").select()
get("name").oninput = () => {
  const item = current()
  const changed = get("name").value !== savedName(item)
  if (changed) drafts.set(key(item), get("name").value)
  else drafts.delete(key(item))
  get("saveName").hidden = !changed
  get("queue").querySelector(".chosen .who span").textContent = get("name").value || "anonymous"
}
get("as").oninput = offerTime
for (const id of ["sort","search","fresh","gaps","others"]) get(id).oninput = () => render(null)
for (const id of ["approve","reject","rematch","restore","unpublish","undo","gallery","remove-gallery"]) get(id).onclick = () => act(id)
document.addEventListener("keydown", event => {
  if (event.metaKey || event.ctrlKey || event.altKey || event.repeat || event.isComposing || saving || !ready) return
  if (event.target === get("as") && event.key === "Enter") { event.preventDefault(); return act("rematch") }
  if (event.target === get("name")) {
    if (event.key === "Enter") { event.preventDefault(); return act("rename") }
    if (event.key === "Escape") {
      get("name").value = savedName(current())
      get("name").oninput()
    }
  }
  if (event.target.matches("input,select")) {
    if (event.key === "Escape" || event.key === "Enter") event.target.blur()
    if (event.target.type !== "checkbox" || event.key === " ") return
  }
  switch (event.key.toLowerCase()) {
    case "/": get("search").focus(); get("search").select(); break
    case "escape": navigate(view); break
    case "arrowdown": case "arrowright": step(1); break
    case "arrowup": case "arrowleft": step(-1); break
    case " ": replay(); break
    case "h": toggleOverlay(); break
    case "b": toggleHands("blue"); break
    case "g": toggleHands("green"); break
    case "f": toggleFavorite(); break
    case "a": act("approve"); break
    case "r": act("reject"); break
    case "m": act("rematch"); break
    case "z": act("undo"); break
    default: return
  }
  event.preventDefault()
})
enter()
setInterval(() => {
  if (ready && !document.hidden) refresh(true)
}, 60000)
