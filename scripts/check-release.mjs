import { validate } from './installer.mjs'

try {
  validate(true, process.platform === 'darwin')
  console.log(
    'Local signing checks passed. Publisher trust and notarization require a signed build.',
  )
} catch (error) {
  console.error(error.message)
  process.exitCode = 1
}
