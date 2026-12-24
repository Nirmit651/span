import { app } from 'electron'
import { Control } from '../src/edge.ts'
import { sides } from '../src/input.ts'
import { identity, Link } from '../src/link.ts'

// Run the production probe and recognition path without starting discovery or opening a socket.
app
  .whenReady()
  .then(async () => {
    const side = sides.find((s) => process.argv.includes(s))
    if (!side) {
      console.error('Choose an edge, e.g. npm run drag -- right')
      return app.exit(2)
    }
    const link = new Link(await identity(), true)
    link.online = true
    const control = new Control(link)
    let pressed = false
    const detect = control.detect.bind(control)
    control.detect = (sample) => {
      if (sample[2] && !pressed) {
        pressed = true
        console.log('Primary button detected')
      }
      detect(sample)
    }
    control.side = side
    control.shareDrag = true
    control.offer = () => {
      console.log('Window drop detected. Nothing shared.')
      app.exit(0)
    }
    control.warn = (message) => {
      console.error(message)
      app.exit(2)
    }
    console.log(
      'Within 30 seconds, drag a disposable window by its title bar to the',
      side,
      'edge of the primary display and release. No capture or remote input.',
    )
    setTimeout(() => {
      console.error(
        pressed
          ? 'No matching window drop. Check snapping and edge selection.'
          : 'No primary button detected. Try a physical mouse or trackpad.',
      )
      app.exit(1)
    }, 30000)
  })
  .catch(() => app.exit(2))
