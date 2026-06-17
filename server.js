require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { Pool } = require("pg");
const OpenAI = require("openai");
const fs = require("fs");
const PDFParse = require("pdf-parse");
const mammoth = require("mammoth");
const path = require("path");
const axios = require("axios");
const { execSync, execFileSync, execFile } = require("child_process");
const { promisify } = require("util");
const execFileAsync = promisify(execFile);

const app = express();

const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || 'https://ai.keybalance.site,https://keybalance.site,http://localhost:3000,http://localhost:8080')
    .split(',')
    .map(s => s.trim())
    .filter(Boolean);

app.use(cors({
    origin: (origin, cb) => {
        if (!origin) return cb(null, true);
        if (ALLOWED_ORIGINS.includes(origin)) return cb(null, true);
        console.warn(`[CORS] Origin не в whitelist: ${origin}`);
        return cb(null, false);
    },
    methods: 'GET,POST,PUT,DELETE,OPTIONS',
    allowedHeaders: 'Content-Type,Authorization'
}));
app.use(express.json());

const PUBLIC_FILES = new Set(['index.html', 'styles.css', 'app.js', 'welcome-bg.png']);
app.get(['/', '/index.html', '/styles.css', '/app.js', '/welcome-bg.png'], (req, res) => {
    const file = req.path === '/' ? 'index.html' : req.path.slice(1);
    if (!PUBLIC_FILES.has(file)) return res.status(404).end();
    res.sendFile(path.join(__dirname, file));
});

const ADMIN_TOKEN = process.env.ADMIN_TOKEN;
function requireAdmin(req, res, next) {
    if (!ADMIN_TOKEN) {
        console.error("[Auth] ADMIN_TOKEN не задан в окружении");
        return res.status(500).json({ error: "Сервер не настроен (отсутствует ADMIN_TOKEN)" });
    }
    const auth = req.headers.authorization || '';
    const token = auth.startsWith('Bearer ') ? auth.slice(7) : null;
    if (!token || token !== ADMIN_TOKEN) {
        return res.status(401).json({ error: "Неавторизованный доступ" });
    }
    next();
}

// === ДИАГНОСТИКА ПРИ СТАРТЕ ===
(async () => {
    console.log("=== ЗАПУСК ДИАГНОСТИКИ СИСТЕМЫ ===");
    try {
        const f = execSync('/usr/bin/ffmpeg -version', { stdio: 'pipe' }).toString().split('\n')[0];
        console.log(`[OK] FFMPEG: ${f}`);
        const y = execSync('/usr/local/bin/yt-dlp --version', { stdio: 'pipe' }).toString().split('\n')[0];
        console.log(`[OK] YT-DLP: ${y}`);
    } catch (e) { console.error("[FAIL] Ошибка диагностики:", e.message); }
})();

const pool = new Pool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: 5432,
});

const openai = new OpenAI({ 
  apiKey: process.env.OPENROUTER_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
  defaultHeaders: { "HTTP-Referer": "https://keybalance.ru", "X-Title": "KeyBalance" }
});

const upload = multer({ dest: "uploads/" });

const SYSTEM_PROMPT = `Ты — экспертный смарт-помощник Ольги. Работай на основе контекста. Если контекст — это транскрипт видео, проанализируй его. Тон: профессиональный, бережный.`;

// 1. ФУНКЦИИ ОБРАБОТКИ
async function processAudioTranscription(filePath, fileName) {
    console.log(`[Transcribe] Обработка аудио: ${fileName}`);
    const uploadsDir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(uploadsDir)) fs.mkdirSync(uploadsDir, { recursive: true });

    // Изолированный каталог для сегментов — параллельные транскрибации не смешаются
    const tempDir = fs.mkdtempSync(path.join(uploadsDir, 'tx_'));
    const segmentPattern = path.join(tempDir, 'seg_%03d.wav');

    try {
        await execFileAsync('/usr/bin/ffmpeg', [
            '-i', filePath,
            '-f', 'segment',
            '-segment_time', '10',
            '-c:a', 'pcm_s16le',
            '-ar', '16000',
            '-ac', '1',
            segmentPattern
        ], { maxBuffer: 10 * 1024 * 1024 });
        const segments = fs.readdirSync(tempDir).filter(f => f.endsWith('.wav')).sort();

        let fullText = "";
        for (let i = 0; i < segments.length; i++) {
            const segPath = path.join(tempDir, segments[i]);
            console.log(`[Gemini] Чанк ${i+1}/${segments.length}`);
            try {
                const base64Audio = fs.readFileSync(segPath).toString('base64');
                let retryModels = ["google/gemini-2.5-flash", "google/gemini-2.5-pro"];
                let partText = "";

                for (const modelId of retryModels) {
                  try {
                    const response = await axios.post("https://openrouter.ai/api/v1/chat/completions", {
                        model: modelId,
                        messages: [{
                            role: "user",
                            content: [
                                { type: "text", text: "Transcribe this audio to Russian verbatim. Return only the transcription text, no commentary." },
                                { type: "input_audio", input_audio: { data: base64Audio, format: "wav" } }
                            ]
                        }]
                    }, {
                        headers: { "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`, "Content-Type": "application/json" },
                        timeout: 60000
                    });
                    partText = response.data?.choices?.[0]?.message?.content || "";
                    if (partText) {
                      console.log(`[Gemini] ✅ Чанк ${i+1} через ${modelId} (${partText.length} симв)`);
                      break;
                    } else {
                      console.warn(`[Gemini] ${modelId} вернул пустоту в чанке ${i+1}`);
                    }
                  } catch (modelErr) {
                    const errBody = modelErr.response?.data?.error?.message || modelErr.message;
                    console.warn(`[Gemini] ${modelId} ошибка: ${errBody}`);
                  }
                }
                fullText += partText + " ";
            } catch (e) {
                console.error(`[Gemini] Ошибка в чанке ${i+1}:`, e.response?.data || e.message);
            } finally {
                if (fs.existsSync(segPath)) fs.unlinkSync(segPath);
            }
        }
        return fullText.trim();
    } catch (e) {
        console.error("Критическая ошибка аудио:", e.message);
        return "";
    } finally {
        try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch {}
    }
}

const TEXT_EXTENSIONS = /\.(md|markdown|txt|text|json|csv|yaml|yml|html|htm|xml|log)$/i;
const AUDIO_VIDEO_EXTENSIONS = /\.(mp3|mp4|wav|m4a|webm|ogg|mov|aac|flac|mkv)$/i;
const IMAGE_EXTENSIONS = /\.(jpg|jpeg|png|gif|webp|heic|heif)$/i;

function isImageAttachment(originalname, mimetype) {
    return (mimetype && mimetype.startsWith('image/')) || IMAGE_EXTENSIONS.test(originalname || '');
}

// Готовит картинку для отправки в мультимодальную LLM: HEIC/HEIF → JPEG через системный ffmpeg,
// остальные форматы (jpg/png/gif/webp) — как есть. Возвращает data URL с base64.
// Бросает Error, если конвертация HEIC провалилась — вызывающий код должен уметь скипнуть файл.
async function prepareImageForVision(filePath, mimetype, originalname) {
    const name = (originalname || '').toLowerCase();
    const isHeic = /heic|heif/i.test(name) || /heic|heif/i.test(mimetype || '');

    let readPath = filePath;
    let outMime = mimetype && mimetype.startsWith('image/') ? mimetype : null;
    let tempJpg = null;

    if (isHeic) {
        tempJpg = filePath + '.jpg';
        try {
            // heif-convert умеет читать iPhone-овский HEIC (libheif).
            // -q 85 — приличное качество, файл ~200-400 КБ для типичной фотки.
            await execFileAsync('/usr/bin/heif-convert', ['-q', '85', filePath, tempJpg]);
            readPath = tempJpg;
            outMime = 'image/jpeg';
        } catch (e) {
            try { if (tempJpg && fs.existsSync(tempJpg)) fs.unlinkSync(tempJpg); } catch {}
            throw new Error(`HEIC→JPEG: ${e.message}`);
        }
    } else if (!outMime) {
        if (/\.png$/i.test(name)) outMime = 'image/png';
        else if (/\.gif$/i.test(name)) outMime = 'image/gif';
        else if (/\.webp$/i.test(name)) outMime = 'image/webp';
        else outMime = 'image/jpeg';
    }

    const buf = fs.readFileSync(readPath);
    if (tempJpg) { try { fs.unlinkSync(tempJpg); } catch {} }
    return {
        dataUrl: `data:${outMime};base64,${buf.toString('base64')}`,
        mime: outMime,
        bytes: buf.length
    };
}

async function processExtractedText(filePath, originalname, mimetype) {
    try {
        const name = (originalname || '').toLowerCase();
        if (mimetype?.includes('pdf') || name.endsWith('.pdf')) {
            const dataBuffer = fs.readFileSync(filePath);
            const data = await PDFParse(dataBuffer);
            return data.text;
        }
        if (name.endsWith('.docx') || name.endsWith('.doc')) {
            const data = await mammoth.extractRawText({ path: filePath });
            return data.value;
        }
        if (mimetype?.startsWith('audio/') || mimetype?.startsWith('video/') || AUDIO_VIDEO_EXTENSIONS.test(name)) {
            return await processAudioTranscription(filePath, originalname);
        }
        // Текстовые форматы (включая .md / .markdown) — читаем как UTF-8
        if (TEXT_EXTENSIONS.test(name) || mimetype?.startsWith('text/') || mimetype === 'application/json' || mimetype === 'application/xml') {
            return fs.readFileSync(filePath, 'utf8');
        }
        // Неизвестный формат — пытаемся как текст, но если в начале есть бинарные байты — отказ
        const buf = fs.readFileSync(filePath);
        const head = buf.slice(0, 512);
        const hasBinary = head.some(b => b === 0 || (b < 9 && b !== 0) || (b > 13 && b < 32 && b !== 27));
        if (hasBinary) {
            console.warn(`[Extract] Бинарный файл без поддержки: ${originalname} (${mimetype})`);
            return "";
        }
        return buf.toString('utf8');
    } catch (e) {
        console.error("Ошибка извлечения:", e.message);
        return "";
    }
}

function isSafeUrl(input) {
    try {
        const u = new URL(input);
        return u.protocol === 'http:' || u.protocol === 'https:';
    } catch { return false; }
}

// Persona — кусок системного промпта, описывающий стиль/тон/специализацию владельца ассистента.
// persona.md      — ручной (приоритет, не перезаписывается автогенерацией).
// persona.auto.md — автогенерированный из базы знаний через /api/persona/regenerate.
// Оба файла склеиваются (ручной идёт первым). Изменения подхватываются без рестарта.
const PERSONA_PATHS = [
    path.join(__dirname, 'persona.md'),
    path.join(__dirname, 'persona.auto.md')
];
let personaCache = { text: '', mtimes: {} };
function readPersona() {
    try {
        const newMtimes = {};
        let changed = false;
        const parts = [];
        for (const p of PERSONA_PATHS) {
            if (fs.existsSync(p)) {
                const stat = fs.statSync(p);
                newMtimes[p] = stat.mtimeMs;
                if (personaCache.mtimes[p] !== stat.mtimeMs) changed = true;
                parts.push(fs.readFileSync(p, 'utf8').trim());
            } else {
                newMtimes[p] = 0;
                if (personaCache.mtimes[p]) changed = true;
            }
        }
        if (changed) {
            personaCache = { text: parts.join('\n\n'), mtimes: newMtimes };
            console.log(`[Persona] Перечитан (${personaCache.text.length} симв., файлов: ${parts.length})`);
        }
        return personaCache.text;
    } catch (e) {
        console.warn('[Persona] Ошибка чтения:', e.message);
        return '';
    }
}

function safeVideoId(input) {
    return typeof input === 'string' && /^[A-Za-z0-9_-]{8,16}$/.test(input) ? input : null;
}

async function fetchUrlContent(url) {
    console.log(`[Link] Обработка: ${url}`);
    if (!isSafeUrl(url)) throw new Error("Невалидный URL");
    if (url.includes('youtube.com') || url.includes('youtu.be')) {
        const rawId = url.includes('v=') ? url.split('v=')[1].split('&')[0] : url.split('youtu.be/')[1].split('?')[0];
        const videoId = safeVideoId(rawId);
        if (!videoId) throw new Error("Невалидный YouTube ID");
        const uploadsDir = path.join(__dirname, 'uploads');
        const filePath = path.join(uploadsDir, `yt_${videoId}_${Date.now()}`);

        try {
            console.log("[YouTube] ЭТАП 1: Субтитры...");
            await execFileAsync('/usr/local/bin/yt-dlp', [
                '--skip-download', '--write-auto-sub',
                '--sub-lang', 'ru,en',
                '--convert-subs', 'srt',
                '-o', `${filePath}.%(ext)s`,
                url
            ], { maxBuffer: 10 * 1024 * 1024 });
            for (const lang of ['ru', 'en']) {
                const f = `${filePath}.${lang}.srt`;
                if (fs.existsSync(f)) {
                    const t = fs.readFileSync(f, 'utf8').replace(/<[^>]+>/g, '').replace(/\d+:\d+:\d+.*/g, '').trim();
                    fs.unlinkSync(f);
                    if (t.length > 200) return `ТРАНСКРИПТ (СУБТИТРЫ):\n${t}`;
                }
            }
        } catch (e) {}

        try {
            console.log("[YouTube] ЭТАП 2: Gemini...");
            await execFileAsync('/usr/local/bin/yt-dlp', [
                '-x', '--audio-format', 'mp3',
                '-o', `${filePath}.%(ext)s`,
                url
            ], { maxBuffer: 10 * 1024 * 1024 });
            if (fs.existsSync(`${filePath}.mp3`)) {
                const text = await processAudioTranscription(`${filePath}.mp3`, "yt.mp3");
                fs.unlinkSync(`${filePath}.mp3`);
                return text;
            }
        } catch (e) {}

        const { stdout: desc } = await execFileAsync('/usr/local/bin/yt-dlp', ['--get-description', '--get-title', url], { maxBuffer: 5 * 1024 * 1024 });
        return "ОПИСАНИЕ ВИДЕО:\n" + desc;
    }
    const resp = await axios.get(url, { timeout: 10000, headers: { 'User-Agent': 'Mozilla/5.0' } });
    return resp.data.replace(/<script\b[^>]*>([\s\S]*?)<\/script>/gmi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
}

// Эмбеддинги — через Cloudflare-Worker прокси (если задан EMBEDDINGS_PROXY_URL),
// иначе напрямую в OpenRouter. Прокси нужен когда сервер в РФ, а OpenRouter блокирует регион.
async function getEmbedding(text) {
    const proxyUrl = process.env.EMBEDDINGS_PROXY_URL;
    const proxyKey = process.env.EMBEDDINGS_PROXY_KEY;
    const useProxy = !!proxyUrl;

    const targetUrl = useProxy ? proxyUrl : "https://openrouter.ai/api/v1/embeddings";
    const headers = {
        "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
        "Content-Type": "application/json"
    };
    if (useProxy && proxyKey) headers["X-Proxy-Key"] = proxyKey;

    const resp = await axios.post(
        targetUrl,
        { model: "openai/text-embedding-3-small", input: text },
        { headers, timeout: 15000 }
    );
    return resp.data?.data?.[0]?.embedding || null;
}

// 2. РОУТЫ
async function saveToDb(title, core, content, docType = 'external') {
    const doc = await pool.query(
        'INSERT INTO documents (title, core, doc_type) VALUES ($1, $2, $3) RETURNING id',
        [title, core, docType]
    );
    const docId = doc.rows[0].id;
    
    // Делим на части по 500 слов
    const chunks = content.split(/\s+/).reduce((acc, word, i) => {
        const idx = Math.floor(i / 500);
        acc[idx] = (acc[idx] || "") + " " + word;
        return acc;
    }, []);

    for (const chunk of chunks) {
        if (!chunk.trim()) continue;
        let embedding = null;
        try {
            console.log(`[Embed] Запрос для чанка (${chunk.length} симв.)${process.env.EMBEDDINGS_PROXY_URL ? ' через прокси' : ''}...`);
            embedding = await getEmbedding(chunk);
            if (embedding) console.log("[Embed] ✅ Эмбеддинг получен");
        } catch (e) {
            console.warn("[Embed] ❌ Ошибка:", e.response?.data || e.message);
        }

        const vector = embedding ? '[' + embedding.join(',') + ']' : null;
        await pool.query('INSERT INTO chunks (document_id, content, embedding) VALUES ($1, $2, $3)', [docId, chunk.trim(), vector]);
    }
    console.log(`[DB] Сохранение документа "${title}" завершено.`);
    return docId;
}

// === ОЧЕРЕДЬ ЗАДАНИЙ ===
// Один Node-процесс, обрабатываем по одному заданию (ffmpeg/yt-dlp ест CPU).
// Worker — отдельный async loop, не блокирует HTTP-обработчики.

async function processJob(job) {
    const { type, payload } = job;

    if (type === 'file') {
        const { filePath, fileName, mimetype, core } = payload;
        if (!fs.existsSync(filePath)) throw new Error(`Файл уже удалён: ${filePath}`);
        try {
            const text = await processExtractedText(filePath, fileName, mimetype);
            if (!text || !text.trim()) throw new Error("Не удалось извлечь текст");
            await saveToDb(fileName, core || 'Психология', text, 'external');
            return `Сохранено: ${fileName}`;
        } finally {
            try { fs.unlinkSync(filePath); } catch {}
        }
    }

    if (type === 'url' || type === 'youtube-video') {
        const { url, title, core } = payload;
        const text = await fetchUrlContent(url);
        if (!text || !text.trim()) throw new Error("Пустой контент");
        const finalTitle = title || `Источник ${Date.now()}`;
        // YouTube-видео грузит сама Ольга со своего канала — это её материалы.
        // type === 'url' для обычных HTML-страниц — оставляем external.
        const docType = type === 'youtube-video' ? 'author' : 'external';
        await saveToDb(finalTitle, core || 'Психология', text, docType);
        return `Сохранено: ${finalTitle}`;
    }

    throw new Error(`Неизвестный тип задания: ${type}`);
}

let workerBusy = false;
async function workerTick() {
    if (workerBusy) return;
    workerBusy = true;
    try {
        const { rows } = await pool.query(
            `UPDATE jobs SET status='processing', started_at=NOW(), attempts=attempts+1
             WHERE id = (SELECT id FROM jobs WHERE status='pending' ORDER BY id ASC LIMIT 1 FOR UPDATE SKIP LOCKED)
             RETURNING *`
        );
        if (rows.length === 0) return;
        const job = rows[0];
        console.log(`[Worker] Запуск job #${job.id} (${job.type})`);
        try {
            const result = await processJob(job);
            await pool.query(`UPDATE jobs SET status='done', finished_at=NOW(), result=$1 WHERE id=$2`, [result, job.id]);
            console.log(`[Worker] ✅ Job #${job.id}: ${result}`);
        } catch (e) {
            console.error(`[Worker] ❌ Job #${job.id}: ${e.message}`);
            await pool.query(`UPDATE jobs SET status='error', finished_at=NOW(), result=$1 WHERE id=$2`, [e.message.slice(0, 1000), job.id]);
        }
    } catch (e) {
        console.error('[Worker] Тик упал:', e.message);
    } finally {
        workerBusy = false;
    }
}

setInterval(workerTick, 3000);

// Авто-очистка осиротевших файлов в uploads/ (после успешной обработки worker сам удаляет,
// но при крашах ноды или OOM могут остаться). Чистим всё, что старше часа.
function cleanupOrphanUploads() {
    try {
        const dir = path.join(__dirname, 'uploads');
        if (!fs.existsSync(dir)) return;
        const cutoffMs = Date.now() - 60 * 60 * 1000;
        let freed = 0;
        for (const name of fs.readdirSync(dir)) {
            const p = path.join(dir, name);
            try {
                const st = fs.statSync(p);
                if (st.mtimeMs < cutoffMs) {
                    if (st.isDirectory()) {
                        fs.rmSync(p, { recursive: true, force: true });
                    } else {
                        fs.unlinkSync(p);
                    }
                    freed += st.size || 0;
                }
            } catch {}
        }
        if (freed > 0) console.log(`[Cleanup] uploads/: освобождено ${(freed / 1024 / 1024).toFixed(1)} МБ старше 1 часа`);
    } catch (e) { console.warn('[Cleanup] uploads error:', e.message); }
}
setInterval(cleanupOrphanUploads, 60 * 60 * 1000); // раз в час
setTimeout(cleanupOrphanUploads, 30 * 1000);       // и через 30с после старта

app.post("/api/upload", upload.array("files", 50), async (req, res) => {
    try {
        // Поддерживаем оба варианта: новый "files" (массив) и старый "file" (одиночный) для обратной совместимости
        const files = (req.files && req.files.length > 0)
            ? req.files
            : (req.file ? [req.file] : []);
        if (files.length === 0) return res.status(400).json({ error: "Нет файлов" });

        const core = req.body.core || 'Психология';
        const jobIds = [];
        for (const file of files) {
            const fileName = Buffer.from(file.originalname, 'latin1').toString('utf8');
            const payload = { filePath: file.path, fileName, mimetype: file.mimetype, core };
            const { rows } = await pool.query(
                `INSERT INTO jobs (type, payload) VALUES ('file', $1) RETURNING id`,
                [payload]
            );
            jobIds.push(rows[0].id);
        }
        res.json({
            success: true,
            queued: files.length,
            jobIds,
            message: `В очередь поставлено файлов: ${files.length}. Прогресс — GET /api/jobs`
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/upload-link", async (req, res) => {
    try {
        const { url, core, force } = req.body;
        if (!url) return res.status(400).json({ error: "Нет ссылки" });
        if (!isSafeUrl(url)) return res.status(400).json({ error: "Невалидный URL" });

        // Дедупликация: тот же URL уже есть в очереди (pending/processing/done) или в базе.
        // Можно перебить флагом force=true.
        if (!force) {
            const dupJob = await pool.query(
                `SELECT id, status FROM jobs WHERE payload->>'url' = $1 AND status IN ('pending', 'processing', 'done') LIMIT 1`,
                [url]
            );
            if (dupJob.rows.length) {
                return res.status(409).json({
                    error: `Эта ссылка уже в очереди или обработана (job #${dupJob.rows[0].id}, статус: ${dupJob.rows[0].status}). Передай force=true чтобы перегрузить.`,
                    existingJobId: dupJob.rows[0].id,
                    existingStatus: dupJob.rows[0].status
                });
            }
        }

        const isYouTube = /youtube\.com|youtu\.be/i.test(url);
        let title = null;
        if (isYouTube) {
            try {
                const { stdout } = await execFileAsync('/usr/local/bin/yt-dlp', ['--get-title', url], { maxBuffer: 1 * 1024 * 1024, timeout: 15000 });
                title = stdout.trim();
            } catch (e) { console.warn("[upload-link] Не удалось получить заголовок:", e.message); }
        }

        const payload = { url, title, core: core || 'Психология' };
        const { rows } = await pool.query(
            `INSERT INTO jobs (type, payload) VALUES ($1, $2) RETURNING id`,
            [isYouTube ? 'youtube-video' : 'url', payload]
        );

        res.json({ success: true, jobId: rows[0].id, message: "Ссылка поставлена в очередь" });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Массовая загрузка YouTube-канала или плейлиста.
// Принимает URL канала (https://www.youtube.com/@name), playlist (?list=...) или просто канал —
// yt-dlp --flat-playlist быстро разворачивает в список видео и каждое ставится в очередь отдельным job.
app.post("/api/upload-channel", async (req, res) => {
    try {
        const { url, core, limit } = req.body;
        if (!url) return res.status(400).json({ error: "Нет ссылки" });
        if (!isSafeUrl(url)) return res.status(400).json({ error: "Невалидный URL" });
        if (!/youtube\.com|youtu\.be/i.test(url)) return res.status(400).json({ error: "Ожидается YouTube URL (канал, плейлист или @handle)" });

        const args = ['--flat-playlist', '--print', '%(id)s\t%(title)s'];
        if (limit && Number.isInteger(limit) && limit > 0) {
            args.push('--playlist-end', String(limit));
        }
        args.push(url);

        console.log(`[upload-channel] Разворачиваю плейлист: ${url}`);
        const { stdout } = await execFileAsync('/usr/local/bin/yt-dlp', args, {
            maxBuffer: 50 * 1024 * 1024,
            timeout: 120000
        });

        const lines = stdout.split('\n').map(l => l.trim()).filter(Boolean);
        const targetCore = core || 'Эзотерика';
        const jobIds = [];
        const skipped = [];

        const duplicates = [];
        for (const line of lines) {
            const tabIdx = line.indexOf('\t');
            const id = tabIdx === -1 ? line : line.slice(0, tabIdx);
            const title = tabIdx === -1 ? `YouTube ${id}` : line.slice(tabIdx + 1);
            if (!safeVideoId(id)) { skipped.push(id); continue; }
            const videoUrl = `https://www.youtube.com/watch?v=${id}`;

            const dup = await pool.query(
                `SELECT 1 FROM jobs WHERE payload->>'url' = $1 AND status IN ('pending','processing','done') LIMIT 1`,
                [videoUrl]
            );
            if (dup.rows.length) { duplicates.push(id); continue; }

            const payload = { url: videoUrl, title: title.trim() || `YouTube ${id}`, core: targetCore };
            const { rows } = await pool.query(
                `INSERT INTO jobs (type, payload) VALUES ('youtube-video', $1) RETURNING id`,
                [payload]
            );
            jobIds.push(rows[0].id);
        }

        res.json({
            success: true,
            queued: jobIds.length,
            skipped: skipped.length,
            duplicates: duplicates.length,
            jobIds,
            message: `В очередь поставлено ${jobIds.length} видео${duplicates.length ? `, пропущено как дубли: ${duplicates.length}` : ''}. Прогресс — GET /api/jobs`
        });
    } catch (e) {
        console.error('[upload-channel] Ошибка:', e.message);
        res.status(500).json({ error: e.message });
    }
});

app.get("/api/jobs", async (req, res) => {
    try {
        const limit = Math.min(parseInt(req.query.limit) || 200, 500);
        const { rows: jobs } = await pool.query(
            `SELECT id, type, status, payload, result, attempts, created_at, started_at, finished_at
             FROM jobs ORDER BY id DESC LIMIT $1`,
            [limit]
        );
        const { rows: summary } = await pool.query(
            `SELECT status, COUNT(*)::int AS count FROM jobs GROUP BY status`
        );
        const counts = Object.fromEntries(summary.map(r => [r.status, r.count]));
        res.json({ counts, jobs });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/jobs/:id", async (req, res) => {
    try {
        const { rowCount } = await pool.query(
            `DELETE FROM jobs WHERE id=$1 AND status IN ('pending', 'error')`,
            [req.params.id]
        );
        if (rowCount === 0) return res.status(409).json({ error: "Можно удалять только pending или error" });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/jobs/:id/retry", async (req, res) => {
    try {
        const MAX_ATTEMPTS = 5;
        const { rows } = await pool.query(
            `SELECT status, attempts FROM jobs WHERE id = $1`,
            [req.params.id]
        );
        if (!rows.length) return res.status(404).json({ error: "Job не найден" });
        if (rows[0].status !== 'error') return res.status(409).json({ error: "Можно ретраить только error" });
        if (rows[0].attempts >= MAX_ATTEMPTS) {
            return res.status(409).json({
                error: `Превышен лимит попыток (${rows[0].attempts}/${MAX_ATTEMPTS}). Загрузите видео ещё раз через /api/upload-link с force=true, либо удалите job и создайте заново.`
            });
        }
        await pool.query(
            `UPDATE jobs SET status='pending', started_at=NULL, finished_at=NULL, result=NULL WHERE id=$1`,
            [req.params.id]
        );
        res.json({ success: true, attempts: rows[0].attempts });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Автогенерация persona.auto.md из загруженных материалов.
// Берёт случайную выборку чанков, шлёт в Claude с промптом-аналитиком,
// сохраняет результат. Файл persona.md (ручной) остаётся нетронутым.
app.post("/api/persona/regenerate", requireAdmin, async (req, res) => {
    try {
        const sampleSize = Math.min(parseInt(req.body?.sampleSize) || 60, 200);
        const core = req.body?.core;

        const { rows } = core
            ? await pool.query(
                `SELECT c.content, d.title FROM chunks c JOIN documents d ON c.document_id = d.id
                 WHERE d.doc_type = 'author' AND LOWER(d.core) = LOWER($1) ORDER BY RANDOM() LIMIT $2`,
                [core, sampleSize])
            : await pool.query(
                `SELECT c.content, d.title FROM chunks c JOIN documents d ON c.document_id = d.id
                 WHERE d.doc_type = 'author' ORDER BY RANDOM() LIMIT $1`,
                [sampleSize]);

        if (rows.length === 0) return res.status(400).json({ error: "В базе нет авторских материалов (doc_type='author')" });

        const corpus = rows.map((r, i) => `--- Фрагмент ${i+1} (из «${r.title}») ---\n${r.content}`)
            .join('\n\n')
            .slice(0, 180000);

        const analystPrompt = `Ты — внимательный аналитик авторского стиля. Ниже — отрывки из материалов одного эксперта (расшифровки видео, посты, методички). Извлеки из них портрет автора по разделам ниже.

КРИТИЧНО ВАЖНО:
- Не выдумывай ничего, чего нет в текстах. Если данных по секции не хватает — напиши "Недостаточно данных для этой секции."
- Не пиши общих фраз ("эксперт помогает людям"). Только конкретика, подкреплённая текстами.
- Цитаты — реальные, как в источниках, без перефразирования.

Формат — markdown, ровно следующие разделы:

# Кто этот эксперт
2-3 предложения: имя (если упоминается), специализация, методика.

# Метод и философия
Что характерно для подхода. Чем отличается. 1 абзац.

# Тон и манера общения
- Длина предложений и ритм речи.
- 5-7 характерных слов или оборотов (с короткими примерами).
- Слова/штампы, которых эксперт НЕ использует (если видно из текстов).
- "ты" или "вы" к читателю.

# Главные темы
5-7 пунктов: о чём говорит чаще всего.

# Целевая аудитория
3-7 сегментов с короткими описаниями (боли, язык, к чему обращается эксперт).

# Примеры стиля
2-3 короткие реальные цитаты из текстов, наиболее характерные. Дословно.

=== ТЕКСТЫ ===
${corpus}`;

        console.log(`[Persona] Regenerate: ${rows.length} фрагментов, ${corpus.length} симв. в промпте`);

        const models = [
            "anthropic/claude-sonnet-4.6",
            "anthropic/claude-haiku-4.5",
            "openai/gpt-4o-mini"
        ];
        let personaContent = null;
        let usedModel = null;
        for (const m of models) {
            try {
                console.log(`[Persona] Пробуем модель: ${m}`);
                const result = await openai.chat.completions.create({
                    model: m,
                    messages: [{ role: "user", content: analystPrompt }]
                });
                personaContent = result.choices[0].message.content;
                usedModel = m;
                break;
            } catch (e) {
                console.warn(`[Persona] ${m} не сработал:`, e.message);
            }
        }
        if (!personaContent) throw new Error("Ни одна модель не доступна для генерации");

        const header = `<!-- АВТОГЕНЕРАЦИЯ от ${new Date().toISOString()} -->\n<!-- Модель: ${usedModel} | Фрагментов: ${rows.length} | Ядро: ${core || 'все'} -->\n<!-- Этот файл переписывается при каждом regenerate. Ручные правки — в persona.md. -->\n\n`;
        const autoPath = path.join(__dirname, 'persona.auto.md');
        fs.writeFileSync(autoPath, header + personaContent, 'utf8');

        personaCache = { text: '', mtimes: {} }; // сбросить кэш — readPersona() перечитает

        res.json({
            success: true,
            fragmentsUsed: rows.length,
            model: usedModel,
            personaLength: personaContent.length,
            preview: personaContent.slice(0, 800)
        });
    } catch (e) {
        console.error('[Persona] regenerate failed:', e.message);
        res.status(500).json({ error: e.message });
    }
});

app.get("/api/persona", requireAdmin, async (req, res) => {
    try {
        const result = {};
        for (const p of PERSONA_PATHS) {
            const name = path.basename(p);
            result[name] = fs.existsSync(p)
                ? { exists: true, size: fs.statSync(p).size, content: fs.readFileSync(p, 'utf8') }
                : { exists: false };
        }
        res.json(result);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// ========== СЕГМЕНТЫ ЦА ==========

app.get("/api/segments", async (req, res) => {
    try {
        const onlyPublished = req.query.published === 'true';
        const filter = onlyPublished ? 'WHERE is_draft = false' : '';
        const { rows } = await pool.query(
            `SELECT id, slug, name, description, is_draft, source FROM segments ${filter} ORDER BY is_draft, name`
        );
        res.json({ segments: rows });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/segments/:id", async (req, res) => {
    try {
        const idOrSlug = req.params.id;
        const isNumeric = /^\d+$/.test(idOrSlug);
        const { rows } = await pool.query(
            `SELECT * FROM segments WHERE ${isNumeric ? 'id = $1' : 'slug = $1'}`,
            [isNumeric ? parseInt(idOrSlug) : idOrSlug]
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Сегмент не найден' });
        res.json(rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.post("/api/segments", async (req, res) => {
    try {
        const { slug, name, description, job_to_be_done, pains, desires, context, language_markers, online_habitat, is_draft, source } = req.body;
        if (!slug || !name) return res.status(400).json({ error: 'slug и name обязательны' });
        const { rows } = await pool.query(
            `INSERT INTO segments (slug, name, description, job_to_be_done, pains, desires, context, language_markers, online_habitat, is_draft, source)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING *`,
            [slug, name, description || '', job_to_be_done || '', pains || [], desires || [], context || '', language_markers || [], online_habitat || '', !!is_draft, source || 'manual']
        );
        res.json(rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put("/api/segments/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        const allowed = ['name', 'description', 'job_to_be_done', 'pains', 'desires', 'context', 'language_markers', 'online_habitat', 'is_draft', 'source'];
        const updates = [];
        const values = [];
        let i = 1;
        for (const k of allowed) {
            if (k in req.body) {
                updates.push(`${k} = $${i++}`);
                values.push(req.body[k]);
            }
        }
        if (!updates.length) return res.status(400).json({ error: 'Нет полей для обновления' });
        updates.push(`updated_at = NOW()`);
        values.push(id);
        const { rows } = await pool.query(
            `UPDATE segments SET ${updates.join(', ')} WHERE id = $${i} RETURNING *`,
            values
        );
        if (rows.length === 0) return res.status(404).json({ error: 'Сегмент не найден' });
        res.json(rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/segments/:id", requireAdmin, async (req, res) => {
    try {
        const { rowCount } = await pool.query('DELETE FROM segments WHERE id = $1', [parseInt(req.params.id)]);
        if (rowCount === 0) return res.status(404).json({ error: 'Сегмент не найден' });
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Триггер-майнинг: для каждой боли сегмента ищет в RAG похожие фрагменты.
// Возвращает по каждой боли топ-K релевантных цитат из материалов.
app.post("/api/triggers/mine", async (req, res) => {
    try {
        const { segmentId, core, topK, threshold, docTypes } = req.body;
        if (!segmentId) return res.status(400).json({ error: 'segmentId обязателен' });

        const seg = await loadSegment(segmentId);
        if (!seg) return res.status(404).json({ error: 'Сегмент не найден' });
        if (!seg.pains?.length) return res.status(400).json({ error: 'У сегмента нет описанных болей' });

        const k = Math.min(parseInt(topK) || 4, 10);
        const dist = parseFloat(threshold) || 0.55; // мягче чем чат — нужны просто похожие фрагменты
        const allowedDocTypes = Array.isArray(docTypes) && docTypes.length ? docTypes : ['author', 'meta'];

        const triggers = [];
        for (const pain of seg.pains) {
            try {
                const emb = await getEmbedding(pain);
                if (!emb) { triggers.push({ pain, matches: [], error: 'embedding failed' }); continue; }
                const vector = '[' + emb.join(',') + ']';
                const params = [vector, allowedDocTypes, k];
                let coreClause = '';
                if (core) { params.push(core); coreClause = `AND LOWER(d.core) = LOWER($${params.length})`; }
                const { rows } = await pool.query(
                    `SELECT d.title, d.doc_type, c.content, (c.embedding <=> $1) AS distance
                     FROM chunks c JOIN documents d ON c.document_id = d.id
                     WHERE c.embedding IS NOT NULL AND d.doc_type = ANY($2) ${coreClause}
                     ORDER BY c.embedding <=> $1 LIMIT $3`,
                    params
                );
                const matches = rows
                    .filter(r => parseFloat(r.distance) <= dist)
                    .map(r => ({
                        title: r.title,
                        doc_type: r.doc_type,
                        distance: parseFloat(parseFloat(r.distance).toFixed(3)),
                        snippet: r.content.slice(0, 400) + (r.content.length > 400 ? '…' : '')
                    }));
                triggers.push({ pain, matches });
            } catch (e) {
                triggers.push({ pain, matches: [], error: e.message });
            }
        }

        const summary = {
            totalPains: seg.pains.length,
            withMatches: triggers.filter(t => t.matches.length > 0).length,
            totalMatches: triggers.reduce((acc, t) => acc + t.matches.length, 0)
        };
        console.log(`[Triggers] Сегмент "${seg.name}": ${summary.withMatches}/${summary.totalPains} болей с триггерами, всего ${summary.totalMatches} цитат`);

        res.json({
            segment: { id: seg.id, slug: seg.slug, name: seg.name },
            params: { topK: k, threshold: dist, core: core || 'все', docTypes: allowedDocTypes },
            summary,
            triggers
        });
    } catch (e) {
        console.error('[Triggers] error:', e.message);
        res.status(500).json({ error: e.message });
    }
});

async function loadSegment(segmentIdOrSlug) {
    if (!segmentIdOrSlug) return null;
    const isNumeric = /^\d+$/.test(String(segmentIdOrSlug));
    const { rows } = await pool.query(
        `SELECT * FROM segments WHERE ${isNumeric ? 'id = $1' : 'slug = $1'}`,
        [isNumeric ? parseInt(segmentIdOrSlug) : segmentIdOrSlug]
    );
    return rows[0] || null;
}

function segmentToPromptBlock(seg) {
    if (!seg) return null;
    const lines = [
        `=== СЕГМЕНТ ЦА: ${seg.name} ===`,
        seg.description && `Описание: ${seg.description}`,
        seg.job_to_be_done && `Главная задача: ${seg.job_to_be_done}`,
        seg.pains?.length && `Боли:\n${seg.pains.map(p => '- ' + p).join('\n')}`,
        seg.desires?.length && `Желания:\n${seg.desires.map(d => '- ' + d).join('\n')}`,
        seg.context && `Контекст: ${seg.context}`,
        seg.language_markers?.length && `Маркеры речи сегмента: ${seg.language_markers.join(', ')}`,
        `\nВажно: собеседник, скорее всего, из этого сегмента. Используй язык и боли сегмента — но не диагностируй и не навешивай ярлык. Не упоминай сам факт «сегмента».`
    ].filter(Boolean);
    return lines.join('\n');
}

// ========== ЧАТ ==========

// Основная логика обработки сообщения чата.
// attachments — массив {name, content} прикреплённых к сообщению файлов (не сохраняются в базу,
// существуют только для текущего ответа).
async function runChat({ message, core, segmentId, history, attachments, images }) {
        const currentCore = core || 'Психология';
        const activeHistory = history || [];
        const segment = await loadSegment(segmentId);
        const attached = Array.isArray(attachments) ? attachments.filter(a => a && a.content) : [];
        const attachedImages = Array.isArray(images) ? images.filter(i => i && i.dataUrl) : [];

        console.log(`[Chat] Запрос: "${message}" | Core: ${currentCore}${segment ? ' | Сегмент: ' + segment.name : ''}${attached.length ? ` | Прикреплено: ${attached.length}` : ''}${attachedImages.length ? ` | Изображений: ${attachedImages.length}` : ''}`);

        // Порог релевантности для cosine distance (1 - cosine similarity).
        // 0.0 = идентичный, 1.0 = ортогональный, 2.0 = противоположный.
        // 0.45 — эмпирический порог для содержательных запросов.
        // Для команд-запросов («найди материалы по X», «покажи всё про X») порог расслабляется
        // до 0.70 — embedding такой команды векторно далеко от длинных фрагментов с конкретным
        // контентом, но материалы в базе всё равно есть и должны находиться.
        const STRICT_THRESHOLD = parseFloat(process.env.RAG_THRESHOLD || '0.45');
        const LOOSE_THRESHOLD = parseFloat(process.env.RAG_THRESHOLD_LOOSE || '0.70');
        const isLookupQuery = /(^|[\s,.!?])(найди|покажи|расскажи про|что есть по|что есть про|какие материалы|материалы по|дай материалы|есть ли что|найдите|покажите|подбери)([\s,.!?]|$)/i.test(message);
        const RELEVANCE_THRESHOLD = isLookupQuery ? LOOSE_THRESHOLD : STRICT_THRESHOLD;

        let context = "";
        let usedSources = [];

        try {
            const embedding = await getEmbedding(message);
            if (embedding) {
                const vector = '[' + embedding.join(',') + ']';
                const { rows: vectorRows } = await pool.query(
                    `SELECT c.content, d.title, d.core, (c.embedding <=> $2) AS distance
                     FROM chunks c JOIN documents d ON c.document_id = d.id
                     WHERE LOWER(d.core) = LOWER($1) AND c.embedding IS NOT NULL
                     ORDER BY c.embedding <=> $2 LIMIT 8`,
                    [currentCore, vector]
                );

                let relevant = vectorRows.filter(r => parseFloat(r.distance) <= RELEVANCE_THRESHOLD);
                console.log(`[RAG] Найдено: ${vectorRows.length}, релевантных (dist≤${RELEVANCE_THRESHOLD}${isLookupQuery ? ', loose' : ''}): ${relevant.length}`);
                if (vectorRows.length > 0) {
                    console.log(`[RAG] Лучший distance: ${parseFloat(vectorRows[0].distance).toFixed(3)} (${vectorRows[0].title})`);
                }

                // Fallback: для lookup-запросов, если embedding не нашёл, делаем ILIKE по ключевым словам.
                if (relevant.length === 0 && isLookupQuery) {
                    const keywords = message
                        .toLowerCase()
                        .replace(/[^а-яёa-z\s]/gi, ' ')
                        .split(/\s+/)
                        .filter(w => w.length >= 4 && !/^(найди|покажи|расскажи|материал|материалы|какие|какой|какая|про|про|какие|дай|про|что|есть|по|какой|какая|какое|какие|про|чтобы|тебе|тебя|меня|можешь|пожалуйста|сейчас|сейчас)$/.test(w));
                    if (keywords.length) {
                        const ilikePatterns = keywords.map(k => `%${k}%`);
                        const condClauses = keywords.map((_, i) => `c.content ILIKE $${i + 3}`).join(' OR ');
                        const { rows: kwRows } = await pool.query(
                            `SELECT DISTINCT ON (d.id) c.content, d.title, d.core
                             FROM chunks c JOIN documents d ON c.document_id = d.id
                             WHERE LOWER(d.core) = LOWER($1) AND (${condClauses})
                             ORDER BY d.id, length(c.content) DESC
                             LIMIT $2`,
                            [currentCore, 5, ...ilikePatterns]
                        );
                        if (kwRows.length) {
                            console.log(`[RAG] Fallback keyword-поиск нашёл ${kwRows.length} материалов по: ${keywords.join(', ')}`);
                            relevant = kwRows.map(r => ({ ...r, distance: 0.99 }));
                        }
                    }
                }

                if (relevant.length > 0) {
                    context = relevant.slice(0, 5).map(r => `[Материал: ${r.title}]\n${r.content}`).join("\n\n---\n\n");
                    usedSources = [...new Set(relevant.slice(0, 5).map(r => r.title))];
                }
            }
        } catch (e) { console.warn("[RAG] Векторный поиск не удался:", e.message); }

        console.log(`[RAG] Итоговый контекст: ${context ? context.length : 0} симв., источники: ${usedSources.join(', ') || '—'}`);

        const persona = readPersona();
        const segmentBlock = segmentToPromptBlock(segment);
        const STATIC_SYSTEM = [
            SYSTEM_PROMPT,
            persona ? `=== О ЛИЧНОСТИ ВЛАДЕЛИЦЫ И ЕЁ МЕТОДЕ ===\n${persona}` : null,
            segmentBlock,
            `=== ПРАВИЛА РАБОТЫ ===
1. У тебя есть база знаний — расшифровки видео, документы, методички. Когда в сообщении пользователя есть блок КОНТЕКСТ — это и есть тексты из базы знаний (транскрипты, статьи, материалы). Никогда не говори "я не могу смотреть видео" или "у меня нет доступа" — текст в КОНТЕКСТ уже извлечён за тебя.
2. Если КОНТЕКСТ пустой ("В базе знаний нет материалов..."), И при этом НЕТ прикреплённых к сообщению файлов или изображений — отвечай честно: "В базе знаний по этому запросу ничего не нашлось. Хочешь — задай вопрос иначе или загрузи материалы." Не выдумывай контент из головы и не подмешивай посторонние знания.
3. Если КОНТЕКСТ есть — отвечай ТОЛЬКО по нему. В конце коротко укажи источник в формате "Из материала: <название>".
3a. Если к сообщению прикреплены файлы или изображения (фото заметок, скриншоты, схемы, таблицы) — внимательно проанализируй их содержание и используй в ответе. Изображения ты видишь напрямую: читай текст с фото, описывай схемы, разбирай таблицы. Никогда не говори "не могу обрабатывать изображения" или "вижу только текст" — если картинка пришла, она у тебя перед глазами.
4. Если просят транскрипт — выдай как есть; если просят анализ/краткое содержание — обработай.
5. Стиль: профессиональный, бережный, без воды и без льстивых "великолепно/потрясающе". Будь критичным, если идея слабая — скажи прямо.`
        ].filter(Boolean).join("\n\n");

        // Прикреплённые ситуативные файлы — текст идёт в userContent отдельным блоком.
        // НЕ сохраняем в базу — это разовый файл к одному сообщению (как в ChatGPT/Claude).
        const attachmentBlock = attached.length
            ? attached.map(a => `[Прикреплённый файл: ${a.name}]\n${a.content}`).join("\n\n---\n\n")
            : null;

        const userContentParts = [];
        if (attachmentBlock) {
            userContentParts.push(`ПРИКРЕПЛЁННЫЕ К ЭТОМУ СООБЩЕНИЮ ФАЙЛЫ (не из базы знаний, разовое вложение):\n${attachmentBlock}`);
        }
        if (attachedImages.length) {
            const names = attachedImages.map(i => i.name).join(', ');
            userContentParts.push(`ПРИКРЕПЛЁННЫЕ ИЗОБРАЖЕНИЯ (${attachedImages.length}): ${names}. Смотри их ниже в этом же сообщении и используй увиденное в ответе.`);
        }
        userContentParts.push(`КОНТЕКСТ ИЗ БАЗЫ ЗНАНИЙ:\n${context || "В базе знаний нет материалов по этому запросу."}`);
        userContentParts.push(`ВОПРОС: ${message}`);
        const userContent = userContentParts.join("\n\n---\n\n");

        const userMessageContent = attachedImages.length > 0
            ? [
                { type: "text", text: userContent },
                ...attachedImages.map(img => ({ type: "image_url", image_url: { url: img.dataUrl } }))
              ]
            : userContent;

        let chatResp = null;
        const models = [
            "anthropic/claude-sonnet-4.6",
            "anthropic/claude-haiku-4.5",
            "openai/gpt-4o-mini"
        ];

        for (const m of models) {
            try {
                console.log(`[Chat] Пробуем модель: ${m}`);
                const isAnthropic = m.startsWith("anthropic/");
                const systemMessage = isAnthropic
                    ? { role: "system", content: [{ type: "text", text: STATIC_SYSTEM, cache_control: { type: "ephemeral" } }] }
                    : { role: "system", content: STATIC_SYSTEM };

                const result = await openai.chat.completions.create({
                    model: m,
                    messages: [systemMessage, ...activeHistory, { role: "user", content: userMessageContent }]
                });
                chatResp = result.choices[0].message.content;
                console.log(`[Chat] ✅ Успех через ${m}`);
                break;
            } catch (err) {
                console.error(`[Chat] ❌ Ошибка модели ${m}:`, err.response?.data || err.message);
            }
        }

        if (!chatResp) throw new Error("AI models unavailable");
        return { reply: chatResp, sources: usedSources };
}

app.post("/api/chat", async (req, res) => {
    try {
        const { message, history, core, messages, segmentId } = req.body;
        const result = await runChat({
            message,
            core,
            segmentId,
            history: messages || history || []
        });
        res.json(result);
    } catch (e) {
        console.error("[Chat Error]:", e.message);
        res.status(500).json({ error: e.message });
    }
});

// Чат с разовыми прикреплёнными файлами. Multipart: files[], message, core, segmentId, history (JSON).
// Файлы парсятся через processExtractedText, текст подмешивается в один system-prompt и удаляется.
// НЕ сохраняется в documents — для постоянной базы используйте /api/upload.
app.post("/api/chat-with-attachment", upload.array("files", 10), async (req, res) => {
    const tempFiles = (req.files || []).map(f => f.path);
    try {
        const { message, core, segmentId } = req.body;
        let history = [];
        try {
            if (req.body.history) history = JSON.parse(req.body.history);
            else if (req.body.messages) history = JSON.parse(req.body.messages);
        } catch (e) { console.warn('[chat-attach] history JSON parse fail:', e.message); }

        if (!message) return res.status(400).json({ error: 'Нет сообщения' });

        const MAX_ATTACHMENT_CHARS = 80000; // ~20K токенов на все файлы вместе
        const MAX_IMAGES = 8;             // лимит на одно сообщение, чтобы не упереться в request size
        const MAX_IMAGE_BYTES = 8 * 1024 * 1024; // 8 МБ на картинку
        const attachments = [];
        const images = [];
        const skipped = [];
        let totalChars = 0;
        for (const f of req.files || []) {
            const name = Buffer.from(f.originalname, 'latin1').toString('utf8');

            if (isImageAttachment(name, f.mimetype)) {
                if (images.length >= MAX_IMAGES) {
                    console.warn(`[chat-attach] Лимит изображений ${MAX_IMAGES} превышен, ${name} пропущен`);
                    skipped.push({ name, reason: 'image_limit' });
                    continue;
                }
                try {
                    const img = await prepareImageForVision(f.path, f.mimetype, name);
                    if (img.bytes > MAX_IMAGE_BYTES) {
                        console.warn(`[chat-attach] ${name}: ${(img.bytes/1024/1024).toFixed(1)} МБ > лимита, пропущено`);
                        skipped.push({ name, reason: 'image_too_large' });
                        continue;
                    }
                    images.push({ name, ...img });
                } catch (e) {
                    console.warn(`[chat-attach] Image fail ${name}:`, e.message);
                    skipped.push({ name, reason: 'image_decode_fail' });
                }
                continue;
            }

            let content = '';
            try {
                content = await processExtractedText(f.path, name, f.mimetype);
            } catch (e) {
                console.warn(`[chat-attach] Не извлёкся ${name}:`, e.message);
            }
            if (!content || !content.trim()) {
                console.warn(`[chat-attach] Пустой текст из ${name}`);
                skipped.push({ name, reason: 'empty_text' });
                continue;
            }
            const available = MAX_ATTACHMENT_CHARS - totalChars;
            if (available <= 0) {
                console.warn(`[chat-attach] Лимит ${MAX_ATTACHMENT_CHARS} превышен, ${name} обрезан`);
                break;
            }
            const trimmed = content.length > available ? content.slice(0, available) + '\n…(обрезано)' : content;
            attachments.push({ name, content: trimmed });
            totalChars += trimmed.length;
        }

        const result = await runChat({ message, core, segmentId, history, attachments, images });
        res.json({
            ...result,
            attachmentsUsed: [
                ...attachments.map(a => ({ name: a.name, chars: a.content.length, type: 'text' })),
                ...images.map(i => ({ name: i.name, bytes: i.bytes, type: 'image' }))
            ],
            skipped
        });
    } catch (e) {
        console.error('[chat-attach Error]:', e.message);
        res.status(500).json({ error: e.message });
    } finally {
        for (const p of tempFiles) {
            try { fs.unlinkSync(p); } catch {}
        }
    }
});

app.get("/api/conversations/:id", async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT * FROM conversations WHERE id = $1', [req.params.id]);
        if (rows.length === 0) return res.status(404).json({ error: "Не найдено" });
        res.json(rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// === РОУТЫ ИСТОРИИ (Conversations) ===
app.get("/api/conversations", async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT id, title, core, messages, updated_at FROM conversations ORDER BY updated_at DESC');
        res.json(rows);
    } catch (e) { res.json([]); }
});

app.post("/api/conversations", async (req, res) => {
    try {
        const { title, core, messages } = req.body;
        const { rows } = await pool.query(
            'INSERT INTO conversations (title, core, messages) VALUES ($1, $2, $3) RETURNING *',
            [title || 'Новый диалог', core || 'Психология', JSON.stringify(messages || [])]
        );
        res.json(rows[0]);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.put("/api/conversations/:id", async (req, res) => {
    try {
        const { messages, title } = req.body;
        if (messages) {
            await pool.query('UPDATE conversations SET messages = $1, updated_at = NOW() WHERE id = $2', [JSON.stringify(messages), req.params.id]);
        }
        if (title) {
            await pool.query('UPDATE conversations SET title = $1 WHERE id = $2', [title, req.params.id]);
        }
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/conversations/:id", async (req, res) => {
    await pool.query('DELETE FROM conversations WHERE id = $1', [req.params.id]);
    res.json({ success: true });
});

// Авто-генерация заголовка диалога по первым сообщениям через LLM.
// Idempotent: если title уже задан (не "Новый диалог" и не пустой) — возвращает текущий.
// Стоит вызывать после первого обмена (user → assistant) и потом не трогать.
app.post("/api/conversations/:id/auto-title", async (req, res) => {
    try {
        const { rows } = await pool.query('SELECT id, title, messages FROM conversations WHERE id = $1', [req.params.id]);
        if (!rows.length) return res.status(404).json({ error: 'Диалог не найден' });
        const conv = rows[0];
        const current = (conv.title || '').trim();
        const isDefault = !current || current === 'Новый диалог' || /^новый\s+диалог/i.test(current);
        if (!isDefault && !req.body?.force) {
            return res.json({ title: conv.title, regenerated: false });
        }

        const msgs = Array.isArray(conv.messages) ? conv.messages : [];
        // Поддерживаем оба формата: стандартный {role, content} и Lovable {sender, text}
        const norm = msgs.map(m => {
            if (!m) return null;
            const role = m.role || (m.sender === 'user' ? 'user' : m.sender === 'bot' ? 'assistant' : null);
            const content = m.content || m.text || '';
            if (!role || !content) return null;
            return { role, content: String(content) };
        }).filter(Boolean);

        // Берём только реальный разговор, без приветствия ассистента
        const realMsgs = norm.filter((m, i) => !(i === 0 && m.role === 'assistant'));
        if (realMsgs.length === 0) return res.json({ title: 'Новый диалог', regenerated: false });

        const usefulMsgs = realMsgs.slice(0, 4)
            .map(m => `${m.role === 'user' ? 'Пользователь' : 'Ассистент'}: ${m.content.slice(0, 600)}`)
            .join('\n\n');

        const prompt = `Дай очень короткий заголовок для этого диалога — 3-6 слов на русском. Только сам заголовок: без кавычек, без точки в конце, без префикса "Заголовок:". Передай суть темы, по которой можно потом найти диалог в списке.\n\nДиалог:\n${usefulMsgs}`;

        let title = null;
        const models = ['anthropic/claude-haiku-4.5', 'anthropic/claude-sonnet-4.6', 'openai/gpt-4o-mini'];
        for (const m of models) {
            try {
                const r = await openai.chat.completions.create({
                    model: m,
                    messages: [{ role: 'user', content: prompt }]
                });
                const raw = (r.choices?.[0]?.message?.content || '').trim();
                title = raw.replace(/^["«»'`]+|["«»'`.]+$/g, '').slice(0, 80);
                if (title) break;
            } catch (e) {
                console.warn(`[AutoTitle] ${m} fail:`, e.message);
            }
        }
        if (!title) return res.status(500).json({ error: 'Не удалось сгенерировать заголовок' });

        await pool.query('UPDATE conversations SET title = $1 WHERE id = $2', [title, conv.id]);
        console.log(`[AutoTitle] #${conv.id}: "${title}"`);
        res.json({ title, regenerated: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.get("/api/test-context", requireAdmin, async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT c.content, d.title FROM chunks c JOIN documents d ON c.document_id = d.id 
             ORDER BY c.id DESC LIMIT 30`
        );
        res.send(`<h1>Контент в базе:</h1>` + rows.map(r => `<h3>[${r.title}]</h3><p>${r.content}</p><hr>`).join(""));
    } catch (e) { res.status(500).send(e.message); }
});

app.get("/api/debug", requireAdmin, async (req, res) => {
    try {
        const status = { db: "searching...", tools: {}, env: {} };
        try {
            const { rows: docs } = await pool.query('SELECT count(*) FROM documents');
            const { rows: chunks } = await pool.query('SELECT count(*) FROM chunks');
            const { rows: embChunks } = await pool.query('SELECT count(*) FROM chunks WHERE embedding IS NOT NULL');
            const { rows: list } = await pool.query('SELECT id, title, core FROM documents ORDER BY id DESC LIMIT 5');
            const { rows: sample } = await pool.query('SELECT content FROM chunks ORDER BY id DESC LIMIT 1');
            const { rows: extensions } = await pool.query("SELECT extname FROM pg_extension WHERE extname = 'vector'");
            
            status.db = { 
                documents: docs[0].count, 
                chunks: chunks[0].count, 
                chunks_with_embeddings: embChunks[0].count,
                vector_extension: extensions.length > 0 ? "Installed" : "NOT INSTALLED",
                sample_text: sample[0]?.content?.substring(0, 100) || "NONE",
                last_docs: list 
            };
        } catch (dbErr) { status.db = "Error: " + dbErr.message; }

        try { status.tools.yt_dlp = execSync('/usr/local/bin/yt-dlp --version').toString().trim(); } catch(e) { status.tools.yt_dlp = "Missing"; }
        try { status.tools.ffmpeg = execSync('/usr/bin/ffmpeg -version').toString().split('\n')[0]; } catch(e) { status.tools.ffmpeg = "Missing"; }
        
        status.env = { has_key: !!process.env.OPENROUTER_API_KEY, db_host: process.env.DB_HOST };
        res.json(status);
    } catch (e) { res.json({ fatal_error: e.message }); }
});

app.get("/api/documents", async (req, res) => {
    try {
        const { rows } = await pool.query(
            `SELECT d.id, d.title, d.core, d.doc_type, d.uploaded_at,
                    COUNT(c.id)::int AS chunks_count
             FROM documents d LEFT JOIN chunks c ON c.document_id = d.id
             GROUP BY d.id ORDER BY d.uploaded_at DESC NULLS LAST, d.id DESC`
        );
        res.json(rows);
    } catch (e) { res.status(500).json({ error: e.message }); }
});

// Полное содержимое документа — склейка всех chunks по порядку.
// Используется для просмотра в UI "База знаний".
app.get("/api/documents/:id", async (req, res) => {
    try {
        const id = parseInt(req.params.id);
        if (!Number.isInteger(id)) return res.status(400).json({ error: 'id должен быть числом' });

        const { rows: docRows } = await pool.query(
            `SELECT id, title, core, doc_type, uploaded_at FROM documents WHERE id = $1`,
            [id]
        );
        if (!docRows.length) return res.status(404).json({ error: 'Документ не найден' });

        const { rows: chunkRows } = await pool.query(
            `SELECT content FROM chunks WHERE document_id = $1 ORDER BY id ASC`,
            [id]
        );
        const content = chunkRows.map(r => r.content).join('\n\n').trim();
        res.json({
            ...docRows[0],
            chunks_count: chunkRows.length,
            content_length: content.length,
            content
        });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/documents", requireAdmin, async (req, res) => {
    try {
        await pool.query('DELETE FROM chunks');
        await pool.query('DELETE FROM documents');
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

app.delete("/api/documents/:id", async (req, res) => {
    try {
        await pool.query('DELETE FROM chunks WHERE document_id = $1', [req.params.id]);
        await pool.query('DELETE FROM documents WHERE id = $1', [req.params.id]);
        res.json({ success: true });
    } catch (e) { res.status(500).json({ error: e.message }); }
});

const PORT = 3000;
app.listen(PORT, () => {
    console.log(`Сервер запущен на порту ${PORT}`);
    initDb();
});

async function initDb() {
  try {
    await pool.query(`CREATE EXTENSION IF NOT EXISTS vector`);
    await pool.query(`
      CREATE TABLE IF NOT EXISTS documents (
        id SERIAL PRIMARY KEY,
        title TEXT,
        core TEXT,
        created_at TIMESTAMP DEFAULT NOW()
      );
      CREATE TABLE IF NOT EXISTS chunks (
        id SERIAL PRIMARY KEY,
        document_id INTEGER REFERENCES documents(id) ON DELETE CASCADE,
        content TEXT,
        embedding VECTOR(1536)
      );
      CREATE TABLE IF NOT EXISTS conversations (
        id SERIAL PRIMARY KEY,
        title VARCHAR(255) DEFAULT 'Новый диалог',
        core VARCHAR(50) DEFAULT 'Психология',
        messages JSONB DEFAULT '[]'::jsonb,
        created_at TIMESTAMP DEFAULT NOW(),
        updated_at TIMESTAMP DEFAULT NOW()
      );
      CREATE INDEX IF NOT EXISTS chunks_document_id_idx ON chunks (document_id);
      CREATE INDEX IF NOT EXISTS documents_core_lower_idx ON documents (LOWER(core));
      CREATE TABLE IF NOT EXISTS jobs (
        id SERIAL PRIMARY KEY,
        type VARCHAR(50) NOT NULL,
        payload JSONB NOT NULL,
        status VARCHAR(20) DEFAULT 'pending',
        result TEXT,
        attempts INT DEFAULT 0,
        created_at TIMESTAMP DEFAULT NOW(),
        started_at TIMESTAMP,
        finished_at TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS jobs_status_idx ON jobs (status, id);
    `);

    try {
      await pool.query(`
        CREATE INDEX IF NOT EXISTS chunks_embedding_cosine_idx
        ON chunks USING ivfflat (embedding vector_cosine_ops) WITH (lists = 10)
      `);
    } catch (e) {
      console.warn("[DB] Не удалось создать ivfflat-индекс (видимо мало данных или старый pgvector):", e.message);
    }

    console.log("[DB] Все таблицы и индексы проверены/созданы");
  } catch (err) {
    console.error("[DB] Ошибка инициализации:", err.message);
  }
}
