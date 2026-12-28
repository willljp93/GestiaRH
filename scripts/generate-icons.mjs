import { readFileSync, writeFileSync, mkdirSync } from 'node:fs';
const icons = JSON.parse(readFileSync(new URL('./gestiarh-icons.json', import.meta.url), 'utf8'));
mkdirSync(new URL('../src-tauri/icons/', import.meta.url), { recursive: true });
for (const [name, b64] of Object.entries(icons)) {
  writeFileSync(new URL(`../src-tauri/icons/${name}`, import.meta.url), Buffer.from(b64, 'base64'));
}
// ICO con PNG embebido (256x256)
const png = Buffer.from(icons['128x128@2x.png'], 'base64');
const header = Buffer.alloc(22);
header.writeUInt16LE(0, 0); header.writeUInt16LE(1, 2); header.writeUInt16LE(1, 4);
header[6] = 0; header[7] = 0; header.writeUInt16LE(1, 10); header.writeUInt32LE(png.length, 14); header.writeUInt32LE(22, 18);
writeFileSync(new URL('../src-tauri/icons/icon.ico', import.meta.url), Buffer.concat([header, png]));
console.log('Iconos GestiaRH generados');
