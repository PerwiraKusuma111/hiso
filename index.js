import crypto from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const MAGIC = Buffer.from([0x54, 0x52]), VER = 1, SALT = 16, IV = 12, TAG = 16, LEN = 4;
const HDR = 2 + 1 + SALT + IV + TAG + LEN;
const derive = (p, s) => crypto.pbkdf2Sync(String(p), s, 310_000, 32, "sha256");
const hex2 = (b) => b.toString(16).padStart(2, "0");
const randFloat = () => crypto.randomBytes(4).readUInt32BE(0) / 0x100000000;
const cleanPath = (p) => p.trim().replace(/^["']|["']$/g, "");

const PALETTES = [
  { sky: ["#d8f3dc", "#95d5b2"], hill: "#52b788", trunk: "#5c4033", leaves: [[45,106,79],[64,145,108],[82,183,136],[116,198,157],[27,67,50]] },
  { sky: ["#fff1e6", "#ffd7ba"], hill: "#cb997e", trunk: "#583101", leaves: [[217,119,6],[234,88,12],[245,158,11],[180,83,9],[251,191,36]] },
  { sky: ["#ffe5ec", "#ffc2d1"], hill: "#fb6f92", trunk: "#4a3228", leaves: [[255,143,171],[251,111,146],[255,179,198],[244,114,182],[219,39,119]] },
  { sky: ["#0f172a", "#1e293b"], hill: "#14532d", trunk: "#3f2e26", leaves: [[16,185,129],[5,150,105],[52,211,153],[4,120,87],[110,231,183]] },
];

function bytesTo6Bit(buf) {
  const out = []; let acc = 0, bits = 0;
  for (const b of buf) { acc = (acc << 8) | b; bits += 8; while (bits >= 6) { bits -= 6; out.push((acc >> bits) & 0x3f); } }
  if (bits > 0) out.push((acc << (6 - bits)) & 0x3f);
  return out;
}

function bit6ToBytes(chunks) {
  const out = []; let acc = 0, bits = 0;
  for (const c of chunks) { acc = (acc << 6) | (c & 0x3f); bits += 6; while (bits >= 8) { bits -= 8; out.push((acc >> bits) & 0xff); } }
  return Buffer.from(out);
}

const embed6 = (rgb, v6) => `#${hex2((rgb[0] & 0xfc) | ((v6 >> 4) & 3))}${hex2((rgb[1] & 0xfc) | ((v6 >> 2) & 3))}${hex2((rgb[2] & 0xfc) | (v6 & 3))}`;
const extract6 = (hex) => ((parseInt(hex.slice(0, 2), 16) & 3) << 4) | ((parseInt(hex.slice(2, 4), 16) & 3) << 2) | (parseInt(hex.slice(4, 6), 16) & 3);

function encryptToTreeSvg(text, pass) {
  const plain = Buffer.from(String(text), "utf8");
  if (!plain.length || !pass) throw new Error("Teks dan passphrase wajib diisi.");
  const salt = crypto.randomBytes(SALT), iv = crypto.randomBytes(IV);
  const c = crypto.createCipheriv("aes-256-gcm", derive(pass, salt), iv);
  const enc = Buffer.concat([c.update(plain), c.final()]);
  const len = Buffer.alloc(LEN); len.writeUInt32BE(enc.length, 0);
  const payload = Buffer.concat([MAGIC, Buffer.from([VER]), salt, iv, c.getAuthTag(), len, enc]);

  const dataChunks = bytesTo6Bit(payload);
  const totalLeaves = Math.max(160, dataChunks.length + 28 + (crypto.randomBytes(1)[0] % 35));
  const pal = PALETTES[crypto.randomBytes(1)[0] % PALETTES.length];
  const clusters = [[250,155,95,70],[185,190,75,60],[315,190,75,60],[215,130,65,55],[285,130,65,55]];

  const leafEls = [];
  for (let i = 0; i < totalLeaves; i++) {
    const v6 = i < dataChunks.length ? dataChunks[i] : (crypto.randomBytes(1)[0] & 0x3f);
    const [cx0, cy0, rxC, ryC] = clusters[i % clusters.length];
    const ang = randFloat() * Math.PI * 2, dist = Math.sqrt(randFloat());
    const cx = (cx0 + Math.cos(ang) * rxC * dist).toFixed(1);
    const cy = (cy0 + Math.sin(ang) * ryC * dist).toFixed(1);
    const rx = (8 + randFloat() * 10).toFixed(1), ry = (4.5 + randFloat() * 5.5).toFixed(1);
    const rot = Math.floor(randFloat() * 360), op = (0.78 + randFloat() * 0.2).toFixed(2);
    const rgb = pal.leaves[Math.floor(randFloat() * pal.leaves.length)];
    leafEls.push(`<ellipse cx="${cx}" cy="${cy}" rx="${rx}" ry="${ry}" transform="rotate(${rot} ${cx} ${cy})" fill="${embed6(rgb, v6)}" opacity="${op}"/>`);
  }

  return [
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 500 500" width="500" height="500">`,
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0%" stop-color="${pal.sky[0]}"/><stop offset="100%" stop-color="${pal.sky[1]}"/></linearGradient></defs>`,
    `<rect width="500" height="500" fill="url(#bg)"/>`,
    `<path d="M0 415 Q140 375 260 405 T500 395 L500 500 L0 500 Z" fill="${pal.hill}"/>`,
    `<path d="M234 420 Q242 330 238 245 Q235 205 185 178 M258 420 Q254 330 262 245 Q265 205 318 175 M246 290 Q246 225 250 165" stroke="${pal.trunk}" stroke-width="18" stroke-linecap="round" fill="none"/>`,
    `<path d="M230 420 Q240 340 242 260 L258 260 Q260 340 272 420 Z" fill="${pal.trunk}"/>`,
    ...leafEls,
    `</svg>`,
    "",
  ].join("\n");
}

function decryptFromTreeSvg(svg, pass) {
  const chunks = [];
  for (const m of String(svg).matchAll(/<ellipse\b[^>]*\bfill="#([0-9a-fA-F]{6})"[^>]*\/?>/g)) {
    chunks.push(extract6(m[1]));
  }
  const buf = bit6ToBytes(chunks);
  if (buf.length < HDR || buf[0] !== MAGIC[0] || buf[1] !== MAGIC[1] || buf[2] !== VER) {
    throw new Error("File SVG bukan file pohon vault yang valid.");
  }
  let o = 3;
  const salt = buf.subarray(o, o += SALT), iv = buf.subarray(o, o += IV);
  const tag = buf.subarray(o, o += TAG), clen = buf.readUInt32BE(o); o += LEN;
  if (clen <= 0 || o + clen > buf.length) throw new Error("Data di dalam SVG rusak.");
  const ct = buf.subarray(o, o + clen);
  try {
    const d = crypto.createDecipheriv("aes-256-gcm", derive(pass, salt), iv);
    d.setAuthTag(tag);
    return Buffer.concat([d.update(ct), d.final()]).toString("utf8");
  } catch { throw new Error("Passphrase salah atau file SVG sudah dimodifikasi."); }
}

let stdinBuf = "";
function ask(q, hidden = false) {
  return new Promise((res, rej) => {
    process.stdout.write(q);
    if (!hidden || !process.stdin.isTTY) {
      const check = () => {
        const n = stdinBuf.indexOf("\n");
        if (n !== -1) {
          const line = stdinBuf.slice(0, n).replace(/\r$/, "");
          stdinBuf = stdinBuf.slice(n + 1);
          process.stdin.off("data", onData);
          process.stdin.off("end", onEnd);
          process.stdin.pause();
          res(line);
          return true;
        }
        return false;
      };
      const onData = (c) => { stdinBuf += c.toString("utf8"); check(); };
      const onEnd = () => {
        process.stdin.off("data", onData);
        const line = stdinBuf.replace(/\r$/, "");
        stdinBuf = "";
        res(line);
      };
      if (check()) return;
      process.stdin.resume();
      process.stdin.on("data", onData);
      process.stdin.once("end", onEnd);
      return;
    }
    let v = ""; process.stdin.setRawMode(true); process.stdin.resume();
    const stop = () => { process.stdin.setRawMode(false); process.stdin.pause(); process.stdin.off("data", fn); };
    const fn = (c) => {
      for (const ch of c.toString("utf8")) {
        if (ch === "\u0003") { stop(); process.stdout.write("\n"); return rej(new Error("Dibatalkan.")); }
        if (ch === "\r" || ch === "\n") { stop(); process.stdout.write("\n"); return res(v); }
        if (ch === "\u007f" || ch === "\b") { if (v.length) { v = v.slice(0, -1); process.stdout.write("\b \b"); } }
        else { v += ch; process.stdout.write("*"); }
      }
    };
    process.stdin.on("data", fn);
  });
}

async function readTxtFile(filePath) {
  const fp = path.resolve(cleanPath(filePath));
  if (!fp.toLowerCase().endsWith(".txt")) {
    throw new Error("File input harus berekstensi .txt.");
  }
  let text;
  try {
    text = await readFile(fp, "utf8");
  } catch (err) {
    throw new Error(`Tidak bisa membaca file "${fp}": ${err.message}`);
  }
  if (!text.length) throw new Error("File .txt kosong.");
  return { text, fp };
}

(async () => {
  const mode = (process.argv[2] || "").toLowerCase() || (await ask("1=Enkripsi, 2=Dekripsi [1/2]: ")).trim();
  if (mode === "1" || mode === "enc") {
    const arg3 = process.argv[3] ? cleanPath(process.argv[3]) : "";
    let sec = "";
    let outArg = process.argv[4] ? cleanPath(process.argv[4]) : "";
    let defName = `tree_${Date.now().toString(36)}.svg`;

    if (arg3 && arg3.toLowerCase().endsWith(".txt")) {
      const { text, fp } = await readTxtFile(arg3);
      sec = text;
      defName = `${path.basename(fp, path.extname(fp))}.svg`;
    } else {
      if (arg3) outArg = arg3;
      const srcMode = (await ask("Sumber teks (1=Ketik langsung, 2=File .txt) [1/2]: ")).trim();
      if (srcMode === "2" || srcMode.toLowerCase() === "txt") {
        const txtPath = await ask("Path file .txt       : ");
        const { text, fp } = await readTxtFile(txtPath);
        sec = text;
        defName = `${path.basename(fp, path.extname(fp))}.svg`;
      } else if (srcMode === "1" || srcMode === "") {
        sec = await ask("Password/teks rahasia: ", true);
      } else {
        throw new Error("Pilihan sumber teks tidak valid.");
      }
    }

    if (!sec.length) throw new Error("Teks rahasia wajib diisi.");
    const p1 = await ask("Buat passphrase      : ", true);
    const p2 = await ask("Ulangi passphrase    : ", true);
    if (!p1) throw new Error("Passphrase wajib diisi.");
    if (p1 !== p2) throw new Error("Passphrase tidak cocok.");

    const out = outArg || cleanPath(await ask(`Simpan ke [${defName}]: `)) || defName;
    const fp = path.resolve(out.toLowerCase().endsWith(".svg") ? out : `${out}.svg`);
    await writeFile(fp, encryptToTreeSvg(sec, p1), "utf8");
    console.log("Tersimpan:", fp);
  } else if (mode === "2" || mode === "dec") {
    const src = cleanPath(process.argv[3] || (await ask("Path file .svg: ")));
    if (!src) throw new Error("Path file .svg wajib diisi.");
    const svg = await readFile(path.resolve(src), "utf8");
    const pass = await ask("Passphrase    : ", true);
    const plain = decryptFromTreeSvg(svg, pass);
    const outTxt = cleanPath(process.argv[4] || (await ask("Simpan ke .txt (Enter untuk tampilkan saja): ")));
    if (outTxt) {
      const fp = path.resolve(outTxt.toLowerCase().endsWith(".txt") ? outTxt : `${outTxt}.txt`);
      await writeFile(fp, plain, "utf8");
      console.log("Hasil dekripsi tersimpan:", fp);
    } else {
      console.log("\n--- ISI RAHASIA ---\n" + plain + "\n-------------------");
    }
  } else {
    throw new Error("Mode tidak valid. Pilih 1 (enc) atau 2 (dec).");
  }
})().catch((e) => { console.error("Gagal:", e.message); process.exit(1); });
