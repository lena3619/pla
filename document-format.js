export const MAX_DOCUMENT_BYTES = 50_000_000;
export const LEGAL_DOCUMENT_MIME_TYPES = {
  pdf: 'application/pdf',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
};

export const MUSIC_DOCUMENT_MIME_TYPES = {
  txt: 'text/plain',
  csv: 'text/csv',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  zip: 'application/zip',
  wav: 'audio/wav',
  mp3: 'audio/mpeg',
  flac: 'audio/flac',
  aif: 'audio/aiff',
  aiff: 'audio/aiff',
  mid: 'audio/midi',
  midi: 'audio/midi',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  mp4: 'video/mp4',
};
export const DOCUMENT_MIME_TYPES = {...LEGAL_DOCUMENT_MIME_TYPES,...MUSIC_DOCUMENT_MIME_TYPES};
export const isMusicOnlyExtension = ext => Object.hasOwn(MUSIC_DOCUMENT_MIME_TYPES,ext);

const binaryText = new TextDecoder();
const directoryText = new TextDecoder('utf-16le');
const endOfChain = 0xfffffffe;
const compoundSignature = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

function hasWordStream(bytes) {
  if (bytes.length < 512 || !compoundSignature.every((byte, index) => bytes[index] === byte)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const format = view.getUint16(26, true);
  const shift = view.getUint16(30, true);
  if (view.getUint16(28, true) !== 0xfffe || !((format === 3 && shift === 9) || (format === 4 && shift === 12))) return false;
  const sectorSize = 2 ** shift;
  const sectorCount = Math.floor(bytes.length / sectorSize) - 1;
  const position = sector => {
    if (sector >= sectorCount) throw new Error('Недействительный сектор DOC.');
    return (sector + 1) * sectorSize;
  };
  const entriesPerSector = sectorSize / 4;
  const numberOfFatSectors = view.getUint32(44, true);
  const numberOfDifatSectors = view.getUint32(72, true);
  if (!numberOfFatSectors || numberOfFatSectors > sectorCount || numberOfDifatSectors > sectorCount) return false;

  const fatSectors = [];
  function readFatLocations(start, count) {
    for (let i = 0; i < count && fatSectors.length < numberOfFatSectors; i++) {
      const address = view.getUint32(start + i * 4, true);
      if (address !== 0xffffffff) fatSectors.push(position(address));
    }
  }
  readFatLocations(76, 109);
  let difat = view.getUint32(68, true);
  for (let index = 0; index < numberOfDifatSectors && fatSectors.length < numberOfFatSectors; index++) {
    const offset = position(difat);
    readFatLocations(offset, entriesPerSector - 1);
    difat = view.getUint32(offset + sectorSize - 4, true);
  }
  if (fatSectors.length !== numberOfFatSectors || new Set(fatSectors).size !== fatSectors.length) return false;

  const directory = [];
  const seen = new Set();
  let sector = view.getUint32(48, true);
  while (sector !== endOfChain) {
    if (seen.has(sector) || !Number.isInteger(fatSectors[Math.floor(sector / entriesPerSector)])) return false;
    seen.add(sector);
    directory.push(position(sector));
    const address = fatSectors[Math.floor(sector / entriesPerSector)] + (sector % entriesPerSector) * 4;
    sector = view.getUint32(address, true);
  }
  if (!directory.length || view.getUint8(directory[0] + 66) !== 5) return false;

  const entriesPerDirectory = sectorSize / 128;
  const pending = [view.getUint32(directory[0] + 76, true)];
  seen.clear();
  while (pending.length) {
    const index = pending.pop();
    if (index === 0xffffffff) continue;
    if (!index || index >= directory.length * entriesPerDirectory || seen.has(index)) return false;
    seen.add(index);
    const offset = directory[Math.floor(index / entriesPerDirectory)] + (index % entriesPerDirectory) * 128;
    const nameLength = view.getUint16(offset + 64, true);
    if (nameLength < 2 || nameLength > 64 || nameLength % 2) return false;
    const name = directoryText.decode(bytes.subarray(offset, offset + nameLength - 2));
    const size = format === 3 ? BigInt(view.getUint32(offset + 120, true)) : view.getBigUint64(offset + 120, true);
    if (view.getUint8(offset + 66) === 2 && name.toLowerCase() === 'worddocument' &&
        size >= 32n && size <= BigInt(bytes.length) && view.getUint32(offset + 116, true) < sectorCount * (sectorSize / 64)) return true;
    pending.push(view.getUint32(offset + 68, true), view.getUint32(offset + 72, true));
  }
  return false;
}

async function hasZipParts(bytes, parts) {
  if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) return false;
  const { ZipReader, Uint8ArrayReader } = globalThis.zip;
  const reader = new ZipReader(new Uint8ArrayReader(bytes));
  try {
    const required = new Set(parts);
    let count=0;
    for await (const entry of reader.getEntriesGenerator()) {
      if (++count>50000) return false;
      if (!entry.directory && !entry.encrypted && entry.uncompressedSize > 0) required.delete(entry.filename);
      if (!required.size) return true;
    }
    return false;
  } finally {
    await reader.close();
  }
}

// Container/signature validation is not malware scanning. Extra formats are never embedded as executable markup; selected media may open on the separate storage origin. ZIP contents are not decompressed here.
const asciiAt=(bytes,offset,text)=>offset>=0&&offset+text.length<=bytes.length&&
  [...text].every((c,i)=>bytes[offset+i]===c.charCodeAt(0));
function isMidi(bytes) {
  if(bytes.length<22||!asciiAt(bytes,0,'MThd'))return false;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const n=v.getUint32(4),format=v.getUint16(8),tracks=v.getUint16(10),division=v.getUint16(12);
  if(n<6||8+n>bytes.length||format>2||!tracks||!division||(format===0&&tracks!==1))return false;
  let at=8+n,count=0;
  while(at+8<=bytes.length){
    const len=v.getUint32(at+4);if(at+8+len>bytes.length)return false;
    if(asciiAt(bytes,at,'MTrk')){if(!len)return false;count++;}
    at+=8+len;
  }
  return at===bytes.length&&count===tracks;
}
function isRiff(bytes,form,little) {
  if(bytes.length<12||!(asciiAt(bytes,0,little?'RIFF':'FORM'))||!asciiAt(bytes,8,form))return false;
  const v=new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength);
  const end=v.getUint32(4,little)+8;
  if(end!==bytes.length)return false;
  let at=12,fmt=false,data=false;
  while(at+8<=end){const len=v.getUint32(at+4,little);if(at+8+len>end)return false;
    if(asciiAt(bytes,at,little?'fmt ':'COMM'))fmt=len>=(little?16:18);
    if(asciiAt(bytes,at,little?'data':'SSND'))data=len>(little?0:8);
    at+=8+len+(len%2);
  }
  return at===end&&fmt&&data;
}
function isMp3(bytes) {
  let at=0;
  if(asciiAt(bytes,0,'ID3')){
    if(bytes.length<10||bytes[3]<2||bytes[3]>4||[...bytes.subarray(6,10)].some(n=>n>127))return false;
    at=10+bytes.subarray(6,10).reduce((n,b)=>n*128+b,0)+(bytes[3]===4&&(bytes[5]&16)?10:0);
  }
  // MPEG audio frame header; reject invalid version, layer, bitrate or frequency.
  return at+4<=bytes.length&&bytes[at]===255&&(bytes[at+1]&0xe0)===0xe0&&
    ((bytes[at+1]>>3)&3)!==1&&((bytes[at+1]>>1)&3)!==0&&
    (bytes[at+2]>>4)>0&&(bytes[at+2]>>4)<15&&((bytes[at+2]>>2)&3)!==3;
}
async function extraSignature(bytes,ext){
  if(ext==='mid'||ext==='midi')return isMidi(bytes);
  if(ext==='wav')return isRiff(bytes,'WAVE',true);
  if(ext==='aif'||ext==='aiff')return isRiff(bytes,'AIFF',false)||isRiff(bytes,'AIFC',false);
  if(ext==='mp3')return isMp3(bytes);
  if(ext==='flac')return bytes.length>42&&asciiAt(bytes,0,'fLaC')&&(bytes[4]&127)===0&&bytes[5]===0&&bytes[6]===0&&bytes[7]===34;
  if(ext==='mp4')return bytes.length>=16&&asciiAt(bytes,4,'ftyp')&&new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0)>=16&&new DataView(bytes.buffer,bytes.byteOffset,bytes.byteLength).getUint32(0)<=bytes.length;
  if(ext==='png')return bytes.length>=45&&[137,80,78,71,13,10,26,10].every((b,i)=>bytes[i]===b)&&asciiAt(bytes,12,'IHDR')&&asciiAt(bytes,bytes.length-8,'IEND');
  if(ext==='jpg'||ext==='jpeg')return bytes.length>=4&&bytes[0]===255&&bytes[1]===216&&bytes.at(-2)===255&&bytes.at(-1)===217;
  if(ext==='txt'||ext==='csv'){
    if(bytes.includes(0))return false;
    // UTF-8 is losslessly supported. Legacy text encodings can be converted by the owner.
    try{new TextDecoder('utf-8',{fatal:true}).decode(bytes);return true;}catch{return false;}
  }
  if(ext==='xlsx')return hasZipParts(bytes,['[Content_Types].xml','_rels/.rels','xl/workbook.xml']);
  if(ext==='zip'){
    if(!asciiAt(bytes,0,'PK\x03\x04'))return false;
    const {ZipReader,Uint8ArrayReader}=globalThis.zip;
    const reader=new ZipReader(new Uint8ArrayReader(bytes));
    try{let count=0;for await(const entry of reader.getEntriesGenerator()){
      if(++count>50000)return false;
    }return count>0;}finally{await reader.close();}
  }
  return false;
}

export async function inspectDocument(file,{allowMusic=false}={}) {
  const name = file.name.normalize('NFC');
  const extension = /\.([a-z0-9]+)$/i.exec(name)?.[1].toLowerCase();
  if (!Object.hasOwn(allowMusic?DOCUMENT_MIME_TYPES:LEGAL_DOCUMENT_MIME_TYPES, extension)) throw new Error(allowMusic?'Неподдерживаемый формат музыкального материала.':'Поддерживаются файлы PDF, DOC и DOCX.');
  if (Array.from(name).length > 255 || /[\\/\u0000-\u001f\u007f-\u009f]/u.test(name)) {
    throw new Error('Переименуйте файл. Допустимы до 255 символов без косой черты и управляющих знаков.');
  }
  if (!file.size) throw new Error('Файл пуст.');
  if (file.size > MAX_DOCUMENT_BYTES) throw new Error('Размер файла превышает 50 МБ.');

  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  let valid;
  try {
    if (extension === 'pdf') valid = /^%PDF-[12]\.\d(?:\r|\n)/.test(binaryText.decode(bytes.subarray(0, 12)));
    else if (extension === 'docx') valid = await hasZipParts(bytes,['[Content_Types].xml', '_rels/.rels', 'word/document.xml']);
    else if(extension==='doc') valid=hasWordStream(bytes);
    else valid=await extraSignature(bytes,extension);
  } catch {
    valid = false;
  }
  if (!valid) throw new Error('Содержимое файла не соответствует расширению. Проверьте, открывается ли оригинал.');
  const checksum = new Uint8Array(await crypto.subtle.digest('SHA-256', buffer));
  const sha256 = Array.from(checksum, byte => byte.toString(16).padStart(2, '0')).join('');
  return { name, extension, size: file.size, sha256, blob: file.slice(0, file.size, DOCUMENT_MIME_TYPES[extension]) };
}
