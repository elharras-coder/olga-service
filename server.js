require("dotenv").config();
const express = require("express");
const cors = require("cors");
const multer = require("multer");
const { Pool } = require("pg");
const OpenAI = require("openai");
const fs = require("fs");
const PDFParse = require("pdf-parse");
const mammoth = require("mammoth");
const Anthropic = require("@anthropic-ai/sdk");
const path = require("path");
const axios = require("axios");
const FormData = require("form-data");
const { execSync } = require("child_process");
let ffmpegPath = "ffmpeg";
try {
  const ffmpegStatic = require("ffmpeg-static");
  if (ffmpegStatic && typeof ffmpegStatic === "string") {
    ffmpegPath = ffmpegStatic;
  }
} catch (e) {
  // ffmpeg-static not found, will use global ffmpeg
}

const app = express();
app.use(cors({
  origin: '*',
  methods: 'GET,POST,PUT,DELETE,OPTIONS',
  allowedHeaders: 'Content-Type,Authorization',
}));
app.use(express.json());
app.use(express.static(__dirname));

const pool = new Pool({
  host: process.env.DB_HOST,
  user: process.env.DB_USER,
  password: process.env.DB_PASSWORD,
  database: process.env.DB_NAME,
  port: 5432,
});

// Настройка OpenAI через OpenRouter (чтобы избежать региональных блокировок)
const openai = new OpenAI({ 
  apiKey: process.env.OPENROUTER_API_KEY || process.env.OPENAI_API_KEY,
  baseURL: "https://openrouter.ai/api/v1",
  defaultHeaders: {
    "HTTP-Referer": "https://keybalance.ru",
    "X-Title": "KeyBalance Agent",
  }
});

// Дополнительный экземпляр для прямой работы с OpenAI (для Whisper и других тяжелых задач, если OpenRouter тормозит)
const openaiNative = new OpenAI({
  apiKey: process.env.OPENAI_API_KEY
});

const anthropic = new Anthropic({
  apiKey: process.env.ANTHROPIC_API_KEY,
});

const upload = multer({ dest: "uploads/" });

const SYSTEM_PROMPT = `Ты — смарт-помощник Ольги, специалиста по методу "Ключ Баланса" (психология, расстановки, астрология).
Ты опираешься ТОЛЬКО на материалы из базы знаний, которые тебе предоставляются в контексте запроса.
Твой тон общения: бережный, честный, взрослый, без страшилок.`;

// Улучшенное декодирование имен файлов
function decodeFilename(name) {
  if (!name) return "unnamed_file";
  try {
    const decoded = Buffer.from(name, 'latin1').toString('utf8');
    if (/[а-яА-ЯёЁ]/.test(decoded)) return decoded;
    return name;
  } catch (e) {
    return name;
  }
}

async function processExtractedText(filePath, originalname, mimetype) {
  try {
    if (mimetype === 'application/pdf' || originalname.toLowerCase().endsWith('.pdf')) {
      const dataBuffer = fs.readFileSync(filePath);
      
      // Максимально надежный вызов PDFParse
      let data;
      try {
        // Пытаемся определить функцию парсинга (учитываем CJS и ESM обертки)
        let parseFunc = (typeof PDFParse === 'function') ? PDFParse : 
                        (PDFParse && typeof PDFParse.default === 'function') ? PDFParse.default : null;
        
        if (!parseFunc && typeof PDFParse === 'object') {
          // Если это объект, поищем в нем любую функцию (на случай странных сборок)
          const firstFunc = Object.values(PDFParse).find(v => typeof v === 'function');
          if (firstFunc) parseFunc = firstFunc;
        }

        // В версии 1.1.1 pdf-parse это всегда простая функция
        const parse = (typeof PDFParse === 'function') ? PDFParse : (PDFParse && PDFParse.default);
        
        if (typeof parse === 'function') {
          console.log("Calling pdf-parse v1.1.1...");
          data = await parse(dataBuffer);
        } else {
          console.error("PDFParse structure:", typeof PDFParse);
          throw new Error("Библиотека pdf-parse (1.1.1) загружена некорректно");
        }
      } catch (pdfErr) {
        console.error("Ошибка внутри PDFParse:", pdfErr.message);
        throw new Error("Не удалось разобрать PDF: " + pdfErr.message);
      }
      
      return data && data.text ? data.text : "";
    } else if (originalname.toLowerCase().endsWith('.docx')) {
      const data = await mammoth.extractRawText({ path: filePath });
      return data.value;
    } else if (
      mimetype.startsWith('audio/') || 
      mimetype.startsWith('video/') || 
      ['.mp3', '.m4a', '.wav', '.ogg', '.mp4', '.mov', '.webm', '.flac'].some(ext => originalname.toLowerCase().endsWith(ext))
    ) {
      console.log(`[Whisper/25.0] Обработка медиа: ${originalname}`);
      const fileSizeMB = fs.statSync(filePath).size / (1024 * 1024);
      console.log(`[Whisper] Размер файла: ${fileSizeMB.toFixed(2)} MB`);

      const ext = path.extname(originalname) || '.mp3';
      const filePathWithExt = filePath + ext;
      fs.copyFileSync(filePath, filePathWithExt);

      try {
        console.log(`[Whisper/25.0] Режим: JSON-Stealth. Модель: GPT-4o-Audio. Нарезка по 60с...`);
        const tempDir = path.join(__dirname, 'uploads', `chunks_${Date.now()}`);
        if (!fs.existsSync(tempDir)) fs.mkdirSync(tempDir, { recursive: true });

        try {
          const segmentPattern = path.join(tempDir, 'part_%03d.wav');
          execSync(`"${ffmpegPath}" -i "${filePathWithExt}" -f segment -segment_time 60 -ar 16000 -ac 1 "${segmentPattern}"`, { stdio: 'pipe' });

          const chunkFiles = fs.readdirSync(tempDir).filter(f => f.startsWith('part_')).sort();
          let fullTranscription = "";

          for (const [index, chunkFile] of chunkFiles.entries()) {
            const chunkPath = path.join(tempDir, chunkFile);
            console.log(`[Whisper/25.0] Отправка части ${index + 1}/${chunkFiles.length} в виде JSON...`);
            
            const fileBuffer = fs.readFileSync(chunkPath);
            const base64Audio = fileBuffer.toString('base64');

            const response = await axios.post("https://openrouter.ai/api/v1/chat/completions", {
                model: "openai/gpt-4o-audio-preview",
                messages: [
                    {
                        role: "user",
                        content: [
                            { type: "text", text: "transcribe it precisely" },
                            {
                                type: "input_audio",
                                input_audio: {
                                    data: base64Audio,
                                    format: "wav"
                                }
                            }
                        ]
                    }
                ]
            }, {
                headers: {
                    "Authorization": `Bearer ${process.env.OPENROUTER_API_KEY}`,
                    "Content-Type": "application/json",
                    "HTTP-Referer": "https://keybalance.site",
                    "X-Title": "KeyBalance"
                },
                timeout: 120000
            });
            
            const text = response.data.choices[0].message.content;
            fullTranscription += (text + " ");
          }

          console.log(`[Whisper/25.0] УСПЕХ: Все чанки обработаны через JSON.`);
          return fullTranscription.trim();
        } catch (err) {
          const errMsg = err.response?.data ? JSON.stringify(err.response.data) : err.message;
          throw new Error(`v25.0 failure: ${errMsg}`);
        } finally {
          try { fs.rmSync(tempDir, { recursive: true, force: true }); } catch (e) {}
        }
      } finally {
        try { if (fs.existsSync(filePathWithExt)) fs.unlinkSync(filePathWithExt); } catch (e) {}
      }
    } else {
      // Пытаемся прочитать как текст (TXT и прочее)
      return fs.readFileSync(filePath, 'utf8');
    }
  } catch (error) {
    console.error("Ошибка извлечения текста из файла:", error);
    throw error;
  }
}

function chunkText(text, maxWords = 250) {
  if (!text) return [];
  const words = text.split(/\s+/);
  const chunks = [];
  for (let i = 0; i < words.length; i += maxWords) {
    chunks.push(words.slice(i, i + maxWords).join(' '));
  }
  return chunks;
}

// 1. ЗАГРУЗКА
app.post("/api/upload", upload.single("file"), async (req, res) => {
  console.log("=== НАЧАЛО ЗАГРУЗКИ ===");
  try {
    const core = req.body.core || 'База знаний';
    const file = req.file;
    if (!file) throw new Error("Файл не получен сервером (multer fail)");

    const decodedName = decodeFilename(file.originalname);
    console.log(`[1/5] Обработка файла: ${decodedName} (${file.mimetype}, ${file.size} bytes)`);

    const extractedText = await processExtractedText(file.path, file.originalname, file.mimetype);
    console.log(`[2/5] Текст извлечен. Размер: ${extractedText?.length || 0} символов`);
    
    // Удаляем временный файл сразу после прочтения
    if (fs.existsSync(file.path)) fs.unlinkSync(file.path);

    if (!extractedText || extractedText.trim().length === 0) {
      throw new Error("Текст из файла не извлечен (пустой результат парсинга)");
    }

    console.log("[3/5] Сохранение в БД (таблица documents)...");
    const docResult = await pool.query(
      'INSERT INTO documents (title, core, file_url) VALUES ($1, $2, $3) RETURNING id',
      [decodedName, core, 'local']
    );
    const docId = docResult.rows[0].id;
    console.log(`[3.1] Документ создан, ID: ${docId}`);

    const chunks = chunkText(extractedText, 250);
    console.log(`[Embed/17.0] Создаем эмбеддинги для ${chunks.length} фрагментов через SDK...`);

    let count = 0;
    for (const chunk of chunks) {
      if (!chunk.trim()) continue;
      
      try {
        // Версия 17.0: Оригинальный способ через SDK
        const embedResp = await openai.embeddings.create({
          input: chunk,
          model: "openai/text-embedding-3-small"
        });
        
        const embeddingStr = '[' + embedResp.data[0].embedding.join(',') + ']';
        await pool.query(
          'INSERT INTO chunks (document_id, content, embedding) VALUES ($1, $2, $3)',
          [docId, chunk, embeddingStr]
        );
        count++;
        if (count % 5 === 0) console.log(`Processed ${count}/${chunks.length} chunks...`);
      } catch (embedErr) {
        console.error(`Ошибка на фрагменте ${count + 1}:`, embedErr.message);
        throw new Error(`Ошибка эмбеддингов: ${embedErr.message}`);
      }
    }

    console.log(`[5/5] УСПЕХ: Файл ${decodedName} загружен. Проиндексировано ${count} фрагментов.`);
    res.json({ success: true, message: `Файл "${decodedName}" успешно добавлен в базу знаний` });
  } catch (err) {
    console.error("!!! КРИТИЧЕСКАЯ ОШИБКА ЗАГРУЗКИ !!!");
    console.error("Тип ошибки:", err.constructor.name);
    console.error("Сообщение:", err.message);
    console.error("Стек:", err.stack);
    res.status(500).json({ error: "Ошибка на сервере", details: err.message });
  }
});

// 2. ЧАТ (с поддержкой OpenRouter и переключением ядер)
app.post("/api/chat", async (req, res) => {
  try {
    const { message, core } = req.body;
    const currentCore = core || 'Психология';
    console.log(`[API/Chat] Поиск в ядре: ${currentCore}`);
    
    // Эмбеддинг вопроса
    const embedResp = await openai.embeddings.create({
      input: message,
      model: "openai/text-embedding-3-small"
    });
    const queryEmbedStr = '[' + embedResp.data[0].embedding.join(',') + ']';

    // Поиск в базе знаний С УЧЕТОМ ЯДРА
    const { rows } = await pool.query(
      `SELECT c.content 
       FROM chunks c
       JOIN documents d ON c.document_id = d.id
       WHERE d.core = $2
       ORDER BY c.embedding <-> $1 
       LIMIT 5`,
      [queryEmbedStr, currentCore]
    );
    
    const contextStr = rows.length > 0 ? rows.map(r => r.content).join('\n\n---\n') : "В выбранном ядре базы знаний пока нет информации.";

    // Настройка промпта под конкретное ядро
    const coreIdentity = currentCore === 'Психология'
      ? "Ты — экспертный ИИ-ассистент Ольги в области Психологии и психотерапии."
      : "Ты — экспертный ИИ-ассистент Ольги в области Эзотерики и Астрологии.";

    const fullSystemPrompt = `${coreIdentity} 
${SYSTEM_PROMPT}
Дополнительное правило: Используй ТОЛЬКО контекст ядра "${currentCore}". 
Если в контексте нет ответа, предложи Ольге дополнить базу знаний по этой теме или ответь на основе общих принципов её метода, если они есть в базе.

КОНТЕКСТ (${currentCore}):
${contextStr}`;

    const models = ["anthropic/claude-3.5-sonnet", "openai/gpt-4o-mini"];
    let finalResponse;

    for (const model of models) {
      try {
        console.log(`Запрос к модели ${model}...`);
        const response = await openai.chat.completions.create({
          model,
          messages: [
            { role: "system", content: fullSystemPrompt },
            { role: "user", content: message }
          ],
        });
        finalResponse = response.choices[0].message.content;
        break; 
      } catch (e) {
        console.error(`Ошибка модели ${model}:`, e.message);
      }
    }

    if (!finalResponse) throw new Error("Ни одна модель AI не ответила");

    res.json({ reply: finalResponse });
  } catch (err) {
    console.error("ОШИБКА ЧАТА:", err);
    res.status(500).json({ error: "Ошибка AI", details: err.message });
  }
});

app.delete("/api/documents/:id", async (req, res) => {
  try {
    const { id } = req.params;
    await pool.query('DELETE FROM chunks WHERE document_id = $1', [id]);
    await pool.query('DELETE FROM documents WHERE id = $1', [id]);
    res.json({ success: true, message: "Документ удален" });
  } catch (err) {
    res.status(500).json({ error: "Ошибка удаления" });
  }
});

app.delete("/api/documents", async (req, res) => {
  try {
    console.log("Очистка всей базы знаний (v8)...");
    await pool.query('TRUNCATE TABLE chunks, documents RESTART IDENTITY CASCADE').catch(async () => {
       await pool.query('DELETE FROM chunks');
       await pool.query('DELETE FROM documents');
    });
    res.json({ success: true, message: "База полностью очищена" });
  } catch (err) {
    res.status(500).json({ error: "Ошибка очистки" });
  }
});

app.get("/api/documents", async (req, res) => {
  try {
    const { rows } = await pool.query('SELECT id, title, core FROM documents ORDER BY id DESC');
    res.json(rows);
  } catch (err) {
    res.status(500).json({ error: "Ошибка получения списка" });
  }
});

app.get("/api/ping", (req, res) => res.json({ status: "ok", version: "9.5 (OpenRouter with Headers)" }));

const PORT = 3000;
app.listen(PORT, "0.0.0.0", () => {
  console.log(`Сервер KeyBalance запущен на порту ${PORT}`);
});
