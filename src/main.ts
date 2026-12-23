import {app} from 'electron'
import {smoke,capturePolicy,permissions} from './media.ts'
app.whenReady().then(async()=>{
  capturePolicy()
  console.log('Screen permission:',permissions())
  await smoke(process.argv.includes('--native-test'))
}).catch(e=>{console.error(e);app.exit(1)})
