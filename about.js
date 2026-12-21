import {paint} from "./ink.js?v=2"

const get = id => document.getElementById(id)
const regions = new Intl.DisplayNames(["en"], { type: "region" })
const dateFormat = new Intl.DateTimeFormat("en", {month:"short",year:"numeric", timeZone:"UTC"})

export function originalCredit(item) {
  const country = item.country ? regions.of(item.country) + ", " : ""
  return (country + dateFormat.format(new Date(item.date))).toLowerCase()
}

// Keep the copy and interactive examples identical on the clock and gallery.
document.body.insertAdjacentHTML("beforeend", `
<dialog id="info" aria-label="About the clock">
  <form method="dialog"><button aria-label="Close" class="close">×</button></form>
  <p>Back in 2016, Google launched <a href="https://quickdraw.withgoogle.com/" target="_blank" rel="noopener">Quick, Draw!</a>, a game where you have 20 seconds to draw something while a neural network tries to guess what it is. One of the prompts was “clock,” but no time was specified.</p>
  <p>I wondered if I could piece together a working clock from those <a href="https://quickdraw.withgoogle.com/data/clock" target="_blank" rel="noopener">120,536 clock sketches</a>. I'd only need one per minute, so 12*60 = 720 unique drawings. Not too hard, right?</p>
  <p>Of course, <button class="oddword" data-odd="0">some</button> <button class="oddword" data-odd="1">sketches</button> <button class="oddword" data-odd="2">were</button> <button class="oddword" data-odd="3">rather</button> <span class="nb"><button class="oddword" data-odd="4">interesting</button>,</span> so I only kept the more reasonable ones (those having a circle with two straight hands from the center, and within 3° of a real time). </p>
  <p>Unfortunately, folks really liked <button class="oddword" data-threes>3 o'clock</button> (roughly 11% of drawings), and nobody drew a very good <button class="oddword" data-miss="270">4:30</button> or <span class="nb"><button class="oddword" data-miss="330">5:30</button>.</span></p>
  <p>In the end, I found drawings for 276 of the 720 minutes<span id="progressFallback">. See what everyone’s drawn so far in the <a href="./gallery.html">gallery</a>.</span><span id="progress" hidden>, but since then, you guys have filled in <a class="nb" id="addedMinutes" href="./gallery.html"></a>! <span id="remainingInvite">That leaves <span id="remainingMinutes"></span>, and I’d love to commission you to <span class="nb"><button id="commission" class="example" disabled>draw one</button> :)</span></span><span id="finishedClock" hidden>That’s all 720 minutes :)</span></span></p>
  <details>
    <summary> using the clock </summary>
    <p>Tap a sketch to replay, or use the arrows on screen or on your keyboard to move one minute at a time. <span class="keys">Hold space to fast-forward through drawings.</span><span class="touch">Hold an arrow to fast-forward through drawings.</span> Press Esc to come back to now.</p>
  </details>
  <details>
    <summary> other lovely clocks </summary>
    <p>While making this, I came across some other ways people have tried to tell time, including <a href="https://carpentersworkshopgallery.com/works/maarten-baas-children-s-clock-10359695999240" target="_blank" rel="noopener">Maarten Baas' Children's Clock</a>, <a href="https://humanclock.com/" target="_blank" rel="noopener">The Human Clock</a>, <a href="https://artclock.redpaperheart.com/" target="_blank" rel="noopener">Art Clock</a> and <a href="https://pudding.cool/projects/clocks/" target="_blank" rel="noopener">The Pudding's Data Clocks</a>. All worth a visit!</p>
  </details>
  <p class="source">Sketches from Google’s <a href="https://github.com/googlecreativelab/quickdraw-dataset" target="_blank" rel="noopener">Quick, Draw! dataset</a> (<a href="https://creativecommons.org/licenses/by/4.0/" target="_blank" rel="noopener">CC BY 4.0</a>).</p>
  <div id="peek" role="tooltip" hidden><div class="faces"></div><div class="where"></div></div>
</dialog>`)
export const info = get("info")

export function showProgress(added, remaining) {
  const remainingLabel = remaining + (remaining === 1 ? " minute" : " minutes")
  get("addedMinutes").textContent = added + " more"
  get("remainingMinutes").textContent = remainingLabel
  get("remainingInvite").hidden = !remaining
  get("finishedClock").hidden = !!remaining
  get("progressFallback").hidden = true
  get("progress").hidden = false
}

// Hover popups in about. "Some sketches were rather... interesting" peeks at a drawing the game
// couldn't recognize, one per word; 3:00 shows a grid of the many ways people drew it.
// A time nobody drew well shows the closest attempts.
const peek = get("peek")
const peekFaces = peek.querySelector(".faces")
const peekWords = info.querySelectorAll(".oddword")
const loadJSON = path => fetch(path).then(r => r.json())
let oddities, threes, misses
let peekFrame
let peekWord
// The popup lives inside the about box: it stays clear of the box's edges and scrolls
// along with the text, above its word when there is room and below it otherwise.
function placePeek(word) {
  const box = info.getBoundingClientRect(), at = word.getBoundingClientRect(), edge = 14
  const x = at.left + at.width/2 - peek.offsetWidth/2 - box.left - info.clientLeft
  const y = at.top - box.top - info.clientTop
  const above = y - peek.offsetHeight - 10
  peek.style.left = Math.min(Math.max(edge, x), info.clientWidth - peek.offsetWidth - edge) + "px"
  peek.style.top = info.scrollTop + (above >= edge ? above : y + at.height + 10) + "px"
}
async function showPeek(word) {
  let items, caption
  if (word.hasAttribute("data-threes")) {
    threes ??= loadJSON("./threes.json")
    items = await threes
    caption = "a sampling"
  } else if (word.dataset.miss) {
    // Times nobody drew well show the four closest attempts instead.
    misses ??= loadJSON("./misses.json")
    items = (await misses)[word.dataset.miss]
    if (!items) return
    caption = `some ${word.textContent.trim()}s`
  } else {
    oddities ??= loadJSON("./odd.json")
    const item = (await oddities)[word.dataset.odd]
    if (!item) return
    items = [item]
    caption = originalCredit(item)
  }
  for (const other of peekWords) other.setAttribute("aria-expanded", other === word)
  peekWord = word
  const columns = items.length > 1 ? 4 : 1
  peek.classList.toggle("many", items.length > 1)
  peek.style.setProperty("--columns", columns)
  peekFaces.replaceChildren(...items.map(() => {
    const canvas = document.createElement("canvas")
    canvas.width = canvas.height = items.length > 1 ? 160 : 320
    return canvas
  }))
  peek.querySelector(".where").textContent = caption
  peek.hidden = false
  placePeek(word)
  cancelAnimationFrame(peekFrame)
  const canvases = [...peekFaces.children]
  if (matchMedia("(prefers-reduced-motion: reduce)").matches) {
    items.forEach((item, i) => paint(canvases[i], item.strokes))
    return
  }
  const lasts = items.map(item => item.strokes.at(-1)[2].at(-1))
  const durations = lasts.map(last => Math.min(2200, Math.max(700, last*.5)))
  const start = performance.now()
  const step = now => {
    const elapsed = Math.max(now - start, 0)
    items.forEach((item, i) => {
      paint(canvases[i], item.strokes, elapsed >= durations[i] ? Infinity : lasts[i]*elapsed/durations[i], items.length > 1 ? .03 : undefined)
    })
    if (durations.some(d => elapsed < d)) peekFrame = requestAnimationFrame(step)
  }
  peekFrame = requestAnimationFrame(step)
}
function hidePeek() {
  cancelAnimationFrame(peekFrame)
  peek.hidden = true
  peekWord = null
  for (const word of peekWords) word.setAttribute("aria-expanded", false)
}
// A finger has no hover: tapping a word opens its popup. It closes on a tap on that word,
// on another word, or anywhere else, and it stays (moving with the text) while you scroll.
let byTouch = false
info.addEventListener("pointerdown", e => { byTouch = e.pointerType !== "mouse" }, true)
// A tap away from the words puts an open popup away; otherwise a tap outside the box closes it.
info.addEventListener("click", e => {
  if (peekWord && !e.target.closest?.(".oddword")) { hidePeek(); return }
  if (e.target !== info) return
  const box = info.getBoundingClientRect()
  if (e.clientX < box.left || e.clientX > box.right || e.clientY < box.top || e.clientY > box.bottom) info.close()
})
for (const word of peekWords) {
  word.addEventListener("pointerenter", e => { if (e.pointerType === "mouse") showPeek(word) })
  word.addEventListener("pointerleave", e => { if (e.pointerType === "mouse") hidePeek() })
  word.addEventListener("click", e => {
    e.preventDefault()
    if (peekWord === word && byTouch) hidePeek()
    else showPeek(word)
  })
  word.addEventListener("keyup", e => { if (e.key === "Tab") showPeek(word) })
  word.addEventListener("blur", hidePeek)
}
info.addEventListener("scroll", () => { if (!byTouch) hidePeek() })

info.addEventListener("close", hidePeek)
