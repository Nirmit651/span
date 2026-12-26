import { contextBridge, ipcRenderer, webUtils } from 'electron'
const api = {
  call: (op: string, data?: unknown) => ipcRenderer.invoke('call', op, data),
  send: (op: string, data?: unknown) => ipcRenderer.send('send', op, data),
  listen: (handle: (op: string, data: any) => void) =>
    ipcRenderer.on('update', (_, op, data) => handle(op, data)),
  pathsAvailable: (file: File) => !!webUtils.getPathForFile(file),
  dropPng: (bytes?: Uint8Array) => ipcRenderer.send('drop', [], bytes),
  drop: (files: File[]) =>
    ipcRenderer.send(
      'drop',
      files.map((file) => webUtils.getPathForFile(file)),
    ),
}
contextBridge.exposeInMainWorld('span', api)
declare global {
  interface Window {
    span: typeof api
  }
}
