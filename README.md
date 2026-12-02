# FiveM Model Scraper

CLI สำหรับดึง metadata ของ GTA V models จากแคตตาล็อก FiveM ของ Electron Services บันทึกเป็น JSON Array แยกตามประเภท รองรับ Node.js 22 ขึ้นไปบน Linux ARM64, Linux x86-64 และ Windows ใช้ Native Fetch กับ Cheerio

## ติดตั้ง

ติดตั้ง Node.js 22 ขึ้นไป เปิดเทอร์มินัลที่โฟลเดอร์โปรเจกต์ แล้วรัน

```sh
node --version
npm ci
npm test
node scraper.js --help
```

บน Raspberry Pi 5 ใช้ Raspberry Pi OS 64-bit และ Node.js รุ่น Linux ARM64 ตรวจด้วย `uname -m` ซึ่งควรได้ `aarch64` และ `node -p process.arch` ซึ่งควรได้ `arm64` เริ่มด้วยค่าเริ่มต้นหรือใช้ `--concurrency 1 --delay 1500` หากต้องการลดงานพร้อมกัน วาง output บนพื้นที่ที่เขียนได้และมีพื้นที่สำหรับไฟล์สำรอง

## วิธีใช้ CLI

```sh
node scraper.js --type vehicle
node scraper.js --type ped
node scraper.js --type weapon
node scraper.js --type prop
node scraper.js --type map
node scraper.js --type interior
node scraper.js --type all --dry-run
node scraper.js --type all --output ./data
node scraper.js --type prop --list-only --refresh-links
node scraper.js --type weapon --retry-failed
node scraper.js --type vehicle --refresh --refresh-links
```

| Option | การทำงาน |
| --- | --- |
| `--type` | ระบุหนึ่งประเภทหรือ `all` ซึ่งทำทีละประเภทตามลำดับใน config |
| `--concurrency` | จำนวน worker สูงสุดในประเภทเดียว ค่าเริ่มต้น 3 |
| `--delay` | ช่วงขั้นต่ำระหว่างการเริ่ม HTTP request ทั้งคิว หน่วย ms ค่าเริ่มต้น 1000 |
| `--timeout` | เวลาสูงสุดต่อ HTTP request รวมการอ่าน body หน่วย ms ค่าเริ่มต้น 15000 |
| `--retries` | จำนวนครั้งที่ลองเพิ่มหลัง request แรก ค่าเริ่มต้น 3 รวมได้ 4 attempts |
| `--output` | โฟลเดอร์ปลายทาง ค่าเริ่มต้น `./data` เทียบกับ working directory |
| `--limit` | จำนวนงาน detail สูงสุดต่อประเภท หรือจำนวน URL ที่แสดงในโหมด list ใช้เพื่อทดสอบ |
| `--resume` | ค่าเริ่มต้น เปิดการใช้ URL cache และข้าม identifier ที่บันทึกสำเร็จแล้ว |
| `--no-resume` | ค้นลิงก์ใหม่และดึงรายละเอียดซ้ำ โดยยังโหลดข้อมูลและ checkpoint เดิม |
| `--refresh` | ดึงรายละเอียดที่เลือกซ้ำ ใช้ URL cache ได้ และเก็บ record เดิมเมื่อดึงซ้ำล้มเหลว |
| `--retry-failed` | ดึงเฉพาะรายการที่ค้างในไฟล์ failed ของประเภทนั้น |
| `--list-only` | พิมพ์ URL และบันทึก cache เมื่อสำรวจครบทุกหน้า |
| `--refresh-links` | สำรวจ pagination ใหม่และแทนที่ URL cache เมื่อสำรวจครบ |
| `--dry-run` | แสดง config และแผนโดยไม่เรียกเครือข่ายหรือเขียนไฟล์ |
| `--verbose` | แสดง debug log เช่น การ retry |
| `--help` | แสดงตัวเลือก CLI |

`--retry-failed` ใช้แยกจาก `--refresh`, `--list-only` และ `--refresh-links` ใช้ `--limit` ร่วมกับโหมดนี้ได้ รายการที่ดึงสำเร็จจะถูกนำออกจากคิว failed ส่วนรายการที่ยังล้มเหลวจะอัปเดต `error`, `attempts`, `statusCode` และ `failedAt` ใน `data/failed/<type>.json`

## สถาปัตยกรรมและ configuration

- `scraper.js` อ่าน options ด้วย `node:util.parseArgs` จัดการ exit code และรับ SIGINT/SIGTERM
- `src/scraper.js` ประสาน discovery, resume, worker pool และการบันทึกผล แชร์ HTTP client หนึ่งตัวตลอดการรัน
- `src/http.js` ดูแล timeout, retries และคิวเริ่ม request ส่วน `src/worker.js` จำกัดจำนวนงานรายละเอียดพร้อมกัน
- `src/pagination.js` อ่านลิงก์ Next, ลิงก์เลขหน้า และจำนวนรายการจาก HTML เก็บ URL แบบไม่ซ้ำ และหยุดเมื่อหน้าว่างหรือซ้ำ หาก metadata ยังระบุว่ามีหน้าหรือรายการที่เหลือ ระบบรายงานว่าไม่ครบและเก็บ cache เดิมไว้
- `src/parser.js` อ่าน label กับค่าในแถวเดียวกันผ่าน Cheerio แล้วแปลงข้อมูลตาม config
- `src/storage.js` จัดการ JSON Array, JSONL journal, backup และลำดับการเขียน ส่วน `src/logger.js` แสดงเปอร์เซ็นต์ อัตราประมวลผล ETA และ summary
- `config/defaults.js` ใช้ตั้งค่า `checkpointInterval` (ค่าเริ่มต้น 10 รายการ) และ `shutdownGrace` (ค่าเริ่มต้น 15000 ms) ส่วน `config/models.js` กำหนดเส้นทาง selector และฟิลด์ของแต่ละประเภท

### Model types และ JSON schema

| ประเภท | เส้นทาง | ไฟล์ | Identifier | ฟิลด์เฉพาะ |
| --- | --- | --- | --- | --- |
| Vehicle | `/models/fivem/vehicle` | `vehicles.json` | `spawnCode` | `make`, `class` |
| Ped | `/models/fivem/ped` | `peds.json` | `modelName` | `group` |
| Weapon | `/models/fivem/weapon` | `weapons.json` | `weaponName` | |
| Prop | `/models/fivem/prop` | `props.json` | `modelName` | |
| Map | `/models/fivem/map` | `maps.json` | `modelName` | |
| Interior | `/models/fivem/interior` | `interiors.json` | `modelName` | |

ทุกประเภทมี `hash` เป็น `{ signed, unsigned, hex }`, `size` เป็น `{ width, length, height }` หน่วยเมตร, `triangles` เป็นจำนวนเต็ม และ `pack` เป็นสตริง ฟิลด์ optional ที่ไม่มีข้อมูลจะเป็น `null` เมื่อเว็บไซต์แสดง hash อย่างน้อยหนึ่งรูปแบบ ระบบตรวจช่วง 32 บิตและสร้างรูปแบบเทียบเท่าสำหรับส่วนที่ขาด ถ้ามีหลายค่าแต่ไม่ตรงกัน รายการนั้นจะเข้าไฟล์ failed ค่า hex เป็นตัวพิมพ์ใหญ่ 8 หลักหลัง `0x` ตัวอย่าง JSON Array ของ Vehicle

```json
[
    {
        "spawnCode": "adder",
        "hash": { "signed": -1216765807, "unsigned": 3078201489, "hex": "0xB779A091" },
        "make": "Truffade",
        "class": "super",
        "size": { "width": 1.92, "length": 4.34, "height": 1.16 },
        "triangles": 22090,
        "pack": "patchday10ng"
    }
]
```

### เพิ่ม Model Type

ตรวจ HTML ของหน้ารายการและรายละเอียดก่อน เพิ่ม entry ใน `config/models.js` ระบุ `path`, ชื่อ `output`, `identifier`, `detailPath` และ selectors ที่ตรงกับหน้าเว็บ ตั้ง `identifierInUrl` ตามความสัมพันธ์ระหว่าง slug กับ identifier ของรายละเอียด และใส่ `query` สำหรับพารามิเตอร์ของหน้ารายการเมื่อจำเป็น เพิ่มฟิลด์ด้วย `label`, `type` และ `required` ได้ทันที CLI จะรับประเภทใหม่จาก config และรวมใน `all` เพิ่ม fixture จาก HTML จริงเพื่อทดสอบ schema ที่เพิ่ม

## Resume, backup และ shutdown

- URL cache อยู่ที่ `data/cache/<type>-links.json` ผลจาก `--limit` ที่สำรวจเพียงบางหน้าจะไม่แทนที่ cache แบบครบ ถ้ามี cache อยู่แล้ว การทดสอบ detail จะใช้รายการ pending จาก cache ตามปกติ
- ระบบโหลด array เดิมและ replay `<type>.jsonl` ก่อนเลือกงาน ใช้ identifier แบบไม่แยกตัวพิมพ์เล็กใหญ่เพื่อ deduplicate และเรียง array ด้วย key เดียวกัน
- แต่ละ checkpoint append ผลสำเร็จและล้มเหลวลง journal แล้ว sync เมื่อจบงาน ระบบเขียน snapshot ผ่าน temporary file และ rename จากนั้นลบ journal หลังบันทึกทั้งสอง snapshot สำเร็จ ใช้หนึ่ง CLI process ต่อ output directory
- ต้นฉบับ `vehicles.json` และ `peds.json` ที่ root เป็นสำเนาจากระบบเดิม และชุดข้อมูลที่ใช้งานเริ่มต้นอยู่ใน `data/` ก่อนแทนที่ model snapshot เดิม ระบบเก็บไฟล์ `*.backup.*` JSON ที่เสียหายหรือไม่ตรงรูปแบบจะถูกเก็บเป็น `*.corrupted.*` ส่วนไฟล์ว่างถือเป็นสถานะเริ่มต้น
- เมื่อรับ SIGINT หรือ SIGTERM ระบบหยุดรับงานและหยุดเริ่ม request ที่รอคิว ให้ detail request ที่กำลังทำงานเสร็จภายในระยะ grace แล้วบันทึก progress/failed และ flush คิวเขียน กดสัญญาณซ้ำเพื่อยกเลิก request ที่กำลังทำงาน เร่งเข้าสู่ขั้นตอนบันทึก รายการที่ถูกยกเลิกยังคงเป็นงานที่ทำต่อได้ Exit code คือ 130 สำหรับ SIGINT, 143 สำหรับ SIGTERM และ 1 เมื่อพบข้อผิดพลาดในการรัน

## Rate limiting และเว็บไซต์ต้นทาง

คิว HTTP เดียวคุมระยะห่างทุก request รวม retry และ redirect ภายใน origin เดียวกัน ใช้ exponential backoff กับ jitter สำหรับปัญหาเครือข่าย, timeout, HTTP 408, 429 และ 5xx HTTP 429 จะพักการเริ่ม request ทั้งคิวตาม `Retry-After` ที่เป็นวินาทีหรือ HTTP date หากไม่มี header ที่อ่านได้ คิวใช้เวลา backoff ของ attempt นั้น HTTP 403 หยุดการเข้าถึงเว็บไซต์สำหรับการรันนั้น

ตรวจเมื่อ 1 ธันวาคม 2026 พบว่า `robots.txt` อนุญาตให้ crawler เข้าถึงเส้นทางสาธารณะ ข้อกำหนดของเว็บไซต์มีเงื่อนไขเกี่ยวกับการคัดลอก เผยแพร่ และใช้บริการเชิงพาณิชย์ โปรดตรวจเงื่อนไขก่อนเผยแพร่หรือใช้งานจริง Scraper ใช้ server-rendered HTML ของหน้า catalog ซึ่งมีข้อมูลที่ต้องใช้ครบจากตัวอย่าง ตรวจแล้วไม่พบเอกสาร public JSON API สำหรับแคตตาล็อกนี้ [robots.txt](https://electron-services.com/robots.txt) · [Terms and Conditions](https://electron-services.com/terms-and-conditions)

## Testing และ troubleshooting

`npm test` ใช้ fixture จาก HTML จริงของรายละเอียดทั้งหกประเภท พร้อม mock HTTP server บน loopback สำหรับ HTTP และ resume integration tests หาก environment ปิดสิทธิ์เปิดพอร์ต ให้รันใน environment ที่อนุญาตให้ bind `127.0.0.1`

ทดสอบกับเว็บไซต์จริงโดยใช้โฟลเดอร์ชั่วคราวและจำกัดสามโมเดลต่อประเภท

```sh
smoke_dir=$(mktemp -d)
node scraper.js --type all --limit 3 --output "$smoke_dir"
```

บน Windows PowerShell

```powershell
$smokeDir = Join-Path ([IO.Path]::GetTempPath()) ("fivem-smoke-" + [guid]::NewGuid())
node scraper.js --type all --limit 3 --output $smokeDir
```

- ถ้าเจอ HTTP 403 ให้ตรวจสิทธิ์และข้อกำหนดของเว็บไซต์ หากเจอ 429 เป็นประจำ ให้เพิ่ม `--delay` และลด `--concurrency`
- ถ้าขึ้น `Incomplete pagination` หรือ `No model URLs found` ให้ตรวจ HTML, ตัวนับ และ selectors แล้วใช้ `--refresh-links` เพื่อทดสอบ discovery ใหม่
- ถ้าขึ้น `Missing or invalid required field` หรือ `Hash mismatch` ให้ดู URL และข้อความในไฟล์ failed แล้วเปรียบเทียบกับหน้ารายละเอียดก่อนรัน `--retry-failed`
- ถ้าเจอ `EACCES` หรือ `EPERM` ระหว่างบันทึก ให้ตรวจสิทธิ์ของโฟลเดอร์ปลายทางและโปรแกรมที่อาจเปิดไฟล์ค้างไว้ ถ้าต้องกู้ข้อมูลจาก backup ให้เก็บสำเนาปัจจุบันก่อนและตรวจ JSON ก่อนนำมาใช้
