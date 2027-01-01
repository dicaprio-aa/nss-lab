import { readFileSync, writeFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

const configPath = fileURLToPath(new URL('../android/app/src/main/assets/capacitor.config.json', import.meta.url))
const config = JSON.parse(readFileSync(configPath, 'utf8'))

if (config.appId !== 'in.nsslab.app') {
  throw new Error(`Unexpected Android app ID in ${configPath}: ${config.appId}`)
}

config.server = {
  ...config.server,
  url: 'https://nss-lab.vercel.app',
  errorPath: 'offline.html',
  allowNavigation: ['nss-lab.vercel.app'],
}

writeFileSync(configPath, `${JSON.stringify(config, null, '\t')}\n`)
