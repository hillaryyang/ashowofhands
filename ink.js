// Names and minutes change during review. The submission time and ink stay together.
export function drawingId(item) {
  let hash = 0
  for (const ch of JSON.stringify(item.strokes)) hash = (Math.imul(hash, 31) + ch.charCodeAt(0)) >>> 0
  return Date.parse(item.date ?? item.at).toString(36) + "-" + hash.toString(36)
}

// Quick, Draw! stores each stroke as three parallel arrays of x, y and milliseconds.
export function paint(canvas, strokes, until = Infinity, weight, ink = "#211f1b") {
  const ctx = canvas.getContext("2d")
  const size = canvas.width
  ctx.clearRect(0, 0, size, size)
  if (!strokes.length) return

  let left = Infinity, top = Infinity, right = -Infinity, bottom = -Infinity
  for (const [xs, ys] of strokes) {
    for (let i = 0; i < xs.length; i++) {
      left = Math.min(left, xs[i])
      right = Math.max(right, xs[i])
      top = Math.min(top, ys[i])
      bottom = Math.max(bottom, ys[i])
    }
  }
  const scale = size * 0.9 / Math.max(right-left, bottom-top, 1)
  ctx.save()
  ctx.translate(size/2, size/2)
  ctx.scale(scale, scale)
  ctx.translate(-(left+right)/2, -(top+bottom)/2)
  ctx.lineJoin = ctx.lineCap = "round"
  ctx.strokeStyle = ink
  ctx.lineWidth = size * (weight ?? (size < 300 ? .031 : .013)) / scale
  drawStrokes(ctx, strokes, until)
  ctx.restore()
  // The review dial uses this same mapping, even when the sketch is off-center.
  return {scale, centerX:(left+right)/2, centerY:(top+bottom)/2}
}

// Re-times a sketch drawn on the pad so the pen moves at one steady speed, with only a beat
// between strokes. Visitors take their time; on the clock their sketches should play back
// as briskly as the Quick, Draw! ones.
export function evenly(strokes, pace = 1.3, beat = 90) {
  let at = 0
  return strokes.map(([xs, ys]) => {
    const times = [Math.round(at)]
    for (let i = 1; i < xs.length; i++) {
      at += Math.hypot(xs[i]-xs[i-1], ys[i]-ys[i-1]) * pace
      times.push(Math.round(at))
    }
    at += beat
    return [xs, ys, times]
  })
}

function drawStrokes(ctx, strokes, until = Infinity) {
  for (const [xs, ys, times] of strokes) {
    if (times[0] > until) break
    ctx.beginPath()
    ctx.moveTo(xs[0], ys[0])
    if (xs.length === 1) ctx.lineTo(xs[0]+.01, ys[0])
    for (let j = 1; j < times.length; j++) {
      if (times[j] > until) {
        const portion = (until-times[j-1]) / (times[j]-times[j-1])
        ctx.lineTo(xs[j-1]+(xs[j]-xs[j-1])*portion, ys[j-1]+(ys[j]-ys[j-1])*portion)
        break
      }
      ctx.lineTo(xs[j], ys[j])
    }
    ctx.stroke()
  }
}

export function sketchpad(canvas, onChange) {
  const context = canvas.getContext("2d")
  let strokes = []
  let pointer = null
  let start = 0
  let active = false
  let animation
  let cleared

  function trace(event) {
    const box = canvas.getBoundingClientRect()
    const project = value => Math.round(Math.max(0, Math.min(1, value))*canvas.width)
    const x = project((event.clientX - box.left) / box.width)
    const y = project((event.clientY - box.top) / box.height)
    const [xs,ys,ts] = strokes.at(-1)
    if (x === xs.at(-1) && y === ys.at(-1)) return
    context.beginPath()
    context.moveTo(xs.at(-1) ?? x, ys.at(-1) ?? y)
    context.lineTo(xs.length ? x : x+.01, y)
    context.stroke()
    xs.push(x)
    ys.push(y)
    ts.push(Math.round(performance.now()-start))
  }

  function redraw(until) {
    cancelAnimationFrame(animation)
    context.clearRect(0,0,canvas.width,canvas.height)
    drawStrokes(context, strokes, until)
    if (until === undefined) onChange(strokes, !!cleared)
  }

  canvas.addEventListener("pointerdown", e => {
    if (!active || pointer !== null || e.button !== 0) return
    e.preventDefault()
    redraw(Infinity)
    cleared = null
    onChange(strokes, false, true)
    pointer = e.pointerId
    canvas.setPointerCapture(pointer)
    if (!strokes.length) start = performance.now()
    strokes.push([[],[],[]])
    trace(e)
  })
  canvas.addEventListener("pointermove", e => {
    if (pointer === e.pointerId) trace(e)
  })
  canvas.addEventListener("pointerup", e => {
    if (pointer === e.pointerId) trace(e)
  })
  canvas.addEventListener("lostpointercapture", e => {
    if (e.pointerId !== pointer) return
    pointer = null
    redraw()
  })

  return {
    begin() {
      strokes = []
      cleared = null
      active = true
      context.strokeStyle = "#211f1b"
      context.lineCap = context.lineJoin = "round"
      context.lineWidth = 12
      redraw()
    },
    // Put back a sketch saved earlier (after a reload).
    restore(saved) {
      if (!saved?.length) return
      strokes = saved
      cleared = null
      start = performance.now() - (strokes.at(-1)[2].at(-1) ?? 0)
      redraw()
    },
    undo() {
      if (pointer === null) {
        if (cleared) {
          strokes = cleared
          cleared = null
          start = performance.now() - strokes.at(-1)[2].at(-1)
        } else strokes.pop()
        redraw()
      }
    },
    clear() {
      if (pointer !== null || !strokes.length) return
      cleared = strokes
      strokes = []
      redraw()
    },
    replay() {
      if (pointer !== null || !strokes.length) return
      const end = strokes.at(-1)[2].at(-1)
      const duration = Math.min(2800, Math.max(600, end * .6))
      const began = performance.now()
      function step(now) {
        const progress = Math.max(0, (now - began) / duration)
        if (progress >= 1) return redraw()
        redraw(end * progress)
        animation = requestAnimationFrame(step)
      }
      cancelAnimationFrame(animation)
      animation = requestAnimationFrame(step)
    },
    finish() {
      cancelAnimationFrame(animation)
      cleared = null
      active = false
      pointer = null
      return strokes
    }
  }
}
