import { GIFEncoder, applyPalette, quantize } from 'gifenc'
import { BufferTarget, CanvasSource, Mp4OutputFormat, Output, WebMOutputFormat, canEncodeVideo } from 'mediabunny'

const videoBitrate = (width: number, height: number, fps: number) =>
  Math.max(2_000_000, Math.round(width * height * fps * .35))
const videoFormats = [
  { codec: 'avc', extension: 'mp4', label: 'MP4', mime: 'video/mp4' },
  { codec: 'vp9', extension: 'webm', label: 'WebM', mime: 'video/webm' },
  { codec: 'vp8', extension: 'webm', label: 'WebM', mime: 'video/webm' },
] as const

export async function rotationVideo(width: number, height: number, fps: number) {
  if (typeof VideoEncoder === 'undefined') return
  for (const format of videoFormats) {
    if (await canEncodeVideo(format.codec, { width, height, frameRate: fps, bitrate: videoBitrate(width, height, fps) }).catch(() => false)) return format
  }
}

type VideoFormat = NonNullable<Awaited<ReturnType<typeof rotationVideo>>>
export type RotationCapture = {
  width: number
  height: number
  frame: (progress: number, context: CanvasRenderingContext2D) => ImageData
  close: () => void
}

export async function encodeRotation(
  capture: RotationCapture, video: VideoFormat | undefined, signal: AbortSignal,
  frames: number, fps: number, progress: (frame: number) => void,
) {
  const { width, height } = capture
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const context = canvas.getContext('2d', { alpha: false })!
  let output: Output | undefined
  const cancel = () => { void output?.cancel().catch(() => {}) }
  try {
    signal.throwIfAborted()
    const gif = video ? undefined : GIFEncoder()
    const target = video ? new BufferTarget() : undefined
    const source = video ? new CanvasSource(canvas, { codec: video.codec, bitrate: videoBitrate(width, height, fps) }) : undefined
    if (video && source && target) {
      output = new Output({ format: video.extension === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(), target })
      output.addVideoTrack(source, { frameRate: fps })
      signal.addEventListener('abort', cancel, { once: true })
      await output.start()
    }
    for (let i = 0; i < frames; i++) {
      // Yield for progress, live controls and model changes. Playback timing
      // is assigned below and never depends on how long rendering takes.
      await new Promise((resolve) => setTimeout(resolve, 0))
      signal.throwIfAborted()
      const image = capture.frame(i / frames, context)
      if (gif) {
        const palette = quantize(image.data, 256)
        gif.writeFrame(applyPalette(image.data, palette), width, height, { palette, delay: 1000 / fps, repeat: 0 })
      } else if (source) {
        context.putImageData(image, 0, 0)
        await source.add(i / fps, 1 / fps)
      }
      progress(i + 1)
    }
    capture.close()
    if (gif) {
      gif.finish()
      return new Blob([gif.bytes()], { type: 'image/gif' })
    }
    source!.close()
    await output!.finalize()
    return new Blob([target!.buffer!], { type: video!.mime })
  } finally {
    capture.close()
    signal.removeEventListener('abort', cancel)
    if (output && output.state !== 'finalized') await output.cancel()
  }
}
