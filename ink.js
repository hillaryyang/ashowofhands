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
  ctx.restore()
}

export function sketchpad(canvas, onChange) {
  const context = canvas.getContext("2d")
  let strokes = []
  let pointer = null
  let start = 0
  let active = false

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

  function redraw() {
    context.clearRect(0,0,canvas.width,canvas.height)
    for (const [xs,ys] of strokes) {
      context.beginPath()
      context.moveTo(xs[0],ys[0])
      if (xs.length === 1) context.lineTo(xs[0]+.01,ys[0])
      for (let i=1; i<xs.length; i++) context.lineTo(xs[i],ys[i])
      context.stroke()
    }
    onChange(strokes)
  }

  canvas.addEventListener("pointerdown", e => {
    if (!active || pointer !== null || e.button !== 0) return
    e.preventDefault()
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
    onChange(strokes)
  })

  return {
    begin() {
      strokes = []
      active = true
      context.strokeStyle = "#211f1b"
      context.lineCap = context.lineJoin = "round"
      context.lineWidth = 12
      redraw()
    },
    undo() {
      if (pointer === null) {
        strokes.pop()
        redraw()
      }
    },
    finish() {
      active = false
      pointer = null
      return strokes
    }
  }
}
