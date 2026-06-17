let currentScreen = 'welcome';
let currentCore = 'Психология'; // По умолчанию
let recognition = null;
let isRecording = false;
let chatHistory = [];

function startCoreChat(core) {
  // Если ядро не передано (например, при прямом переходе в чат), ставим по умолчанию
  currentCore = core || currentCore || 'Психология';
  
  const header = document.querySelector('.chat-header');
  const status = document.getElementById('chat-status');
  const selector = document.getElementById('chat-core-selector');

  // Обновляем кнопки селектора в шапке
  if (selector) {
    const btns = selector.querySelectorAll('.chat-core-btn');
    btns.forEach(btn => {
      btn.classList.remove('active');
      if (btn.textContent.includes(currentCore)) {
        btn.classList.add('active');
      }
    });
  }
  
  if (header) {
    header.className = 'chat-header ' + (currentCore === 'Психология' ? 'psychology' : 'esoterica');
  }

  if (status) {
    status.textContent = 'активно ядро: ' + currentCore;
  }

  navigateTo('chat');
}

function switchChatCore(core) {
  currentCore = core;
  
  // Обновляем селектор
  const selector = document.getElementById('chat-core-selector');
  if (selector) {
    const btns = selector.querySelectorAll('.chat-core-btn');
    btns.forEach(btn => {
      btn.classList.remove('active');
      if (btn.textContent.includes(core)) {
        btn.classList.add('active');
      }
    });
  }

  // Обновляем шапку
  const header = document.querySelector('.chat-header');
  if (header) {
    header.className = 'chat-header ' + (core === 'Психология' ? 'psychology' : 'esoterica');
  }

  const status = document.getElementById('chat-status');
  if (status) status.textContent = 'активно ядро: ' + core;

  showToast(`Ядро переключено на: ${core}`);
}

function navigateTo(screenId) {
  const screens = document.querySelectorAll('.screen');
  const nav = document.getElementById('bottom-nav');
  const navItems = document.querySelectorAll('.nav-item');

  screens.forEach(s => s.classList.remove('active'));

  const target = document.getElementById('screen-' + screenId);
  if (target) {
    target.classList.add('active');
    currentScreen = screenId;
  }

  // Show/hide bottom nav
  if (screenId === 'welcome' || screenId === 'chat') {
    nav.style.display = 'none';
  } else {
    nav.style.display = 'flex';
  }

  // Update active nav item
  navItems.forEach(item => {
    item.classList.remove('active');
    if (item.dataset.screen === screenId) {
      item.classList.add('active');
    }
  });

  // Scroll chat to bottom if navigating to chat
  if (screenId === 'chat') {
    // Синхронизируем UI чата с текущим ядром при входе
    const selector = document.getElementById('chat-core-selector');
    if (selector) {
      const btns = selector.querySelectorAll('.chat-core-btn');
      btns.forEach(btn => {
        btn.classList.remove('active');
        if (btn.textContent.includes(currentCore)) btn.classList.add('active');
      });
    }
    const status = document.getElementById('chat-status');
    if (status) status.textContent = 'активно ядро: ' + currentCore;

    setTimeout(() => {
      const msgs = document.getElementById('chat-messages');
      if (msgs) msgs.scrollTop = msgs.scrollHeight;
    }, 100);
  }
}

// ========== CHAT ==========
const botResponses = {
  'Структурировать идею для поста': `Отличная идея! 🌿 Давай структурируем пост. Расскажи:\n\n1. Какая основная мысль?\n2. Для какой аудитории?\n3. Какую эмоцию хочешь вызвать?\n\nЯ помогу оформить в формате, который работает в соцсетях.`,
  'Найди материалы по расстановкам': `📚 Нашла в базе знаний по расстановкам:\n\n• «Расстановка: работа с клиентом» — конспект сессии\n• «Основы метода Ключ Баланса» — раздел 3\n• «Роль осознанности в системных расстановках» — статья\n\nКакой материал открыть?`,
  'Помоги написать статью': `✍️ С удовольствием помогу! Для начала:\n\n• Какая тема статьи?\n• Где планируешь публиковать?\n• Есть ли заметки или черновики?\n\nМогу предложить структуру или начать с мозгового штурма.`,
  'Анализ сильных сторон': `🔍 Для анализа сильных сторон по методу «Ключ Баланса» я могу:\n\n1. Провести диалоговую диагностику\n2. Помочь структурировать наблюдения\n3. Сформировать карту баланса\n\nС чего начнём?`,
};

const defaultResponses = [
  'Интересная мысль! Давай развернём эту идею подробнее. Какой аспект тебя больше всего интересует?',
  'Хороший вопрос. Вот что я нашла в базе знаний по этой теме... Хочешь, углубимся в детали?',
  'Записала! 📝 Могу помочь структурировать это для статьи или поста. Что предпочитаешь?',
  'Вижу связь с разделом «Баланс сильных и слабых сторон» в твоём методе. Хочешь, помогу интегрировать?',
  'Отличная идея для развития метода! Могу помочь оформить это в презентацию для мастер-класса.',
];

async function sendMessageToServer(text) {
  showTyping();
  try {
    const response = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ 
        message: text,
        core: currentCore,
        history: chatHistory
      })
    });
    const data = await response.json();
    hideTyping();
    if (data.reply) {
      chatHistory.push({ role: 'user', content: text });
      chatHistory.push({ role: 'assistant', content: data.reply });
      if (chatHistory.length > 30) chatHistory = chatHistory.slice(chatHistory.length - 30);
      
      addMessage(data.reply, 'bot');
    } else {
      addMessage('Произошла ошибка при получении ответа.', 'bot');
    }
  } catch (error) {
    hideTyping();
    console.error(error);
    addMessage('Сервер недоступен. Убедитесь, что сервер запущен (в Antigravity).', 'bot');
  }
}

function sendSuggestion(text) {
  addMessage(text, 'user');
  const chips = document.getElementById('suggestion-chips');
  if (chips) chips.style.display = 'none';
  
  setTimeout(() => {
    sendMessageToServer(text);
  }, 300);
}

function sendMessage() {
  const input = document.getElementById('chat-input');
  if (!input) return;
  const text = input.value.trim();
  if (!text) return;

  addMessage(text, 'user');
  input.value = '';

  setTimeout(() => {
    sendMessageToServer(text);
  }, 300);
}

function handleChatKey(event) {
  if (event.key === 'Enter') sendMessage();
}

// ========== VOICE INPUT ==========
function toggleVoice() {
    const SpeechRecognition = window.SpeechRecognition || window.webkitSpeechRecognition;
    const btn = document.getElementById('voice-btn');
    const input = document.getElementById('chat-input');

    if (!SpeechRecognition) {
        alert("К сожалению, ваш браузер не поддерживает голосовой ввод.");
        return;
    }

    if (isRecording) {
        recognition.stop();
        return;
    }

    if (!recognition) {
        recognition = new SpeechRecognition();
        recognition.lang = 'ru-RU';
        recognition.continuous = true;
        recognition.interimResults = true;

        recognition.onstart = () => {
            isRecording = true;
            btn.classList.add('recording');
            input.placeholder = "Слушаю вас...";
        };

        recognition.onresult = (event) => {
            let finalText = '';
            let interimText = '';
            for (let i = 0; i < event.results.length; i++) {
                const transcript = event.results[i][0].transcript;
                if (event.results[i].isFinal) {
                    finalText += transcript + ' ';
                } else {
                    interimText += transcript;
                }
            }
            input.value = (finalText + interimText).trim();
        };

        recognition.onerror = (event) => {
            console.error("Speech recognition error:", event.error);
            if (event.error === 'aborted' || event.error === 'network') {
                // Не останавливаем UI при временных ошибках, пробуем перезапустить
                if (isRecording) {
                    try { recognition.start(); } catch(e) {}
                    return;
                }
            }
            stopRecordingUI();
        };

        recognition.onend = () => {
            // Авто-перезапуск если пользователь не нажал стоп
            if (isRecording) {
                try { recognition.start(); } catch(e) { stopRecordingUI(); }
                return;
            }
            stopRecordingUI();
        };
    }

    try {
        recognition.start();
    } catch (e) {
        console.error("Recognition start error:", e);
    }
}

function stopRecordingUI() {
    isRecording = false;
    const btn = document.getElementById('voice-btn');
    const input = document.getElementById('chat-input');
    if (btn) btn.classList.remove('recording');
    if (input) input.placeholder = "Сообщение...";
}

function addMessage(text, sender) {
  const container = document.getElementById('chat-messages');
  const msg = document.createElement('div');
  msg.className = 'message ' + sender;
  
  const now = new Date();
  const time = now.getHours().toString().padStart(2, '0') + ':' + 
               now.getMinutes().toString().padStart(2, '0');
  
  // Создаем контейнер для текста
  let contentHtml = text.replace(/\n/g, '<br>');
  
  // Добавляем функциональные кнопки для ответов бота
  if (sender === 'bot') {
    contentHtml += `
      <div class="message-actions">
        <button class="action-btn copy-btn" title="Копировать текст">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z"/></svg>
        </button>
        <button class="action-btn reply-btn" title="Ответить">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M10 9V5l-7 7 7 7v-4.1c5 0 8.5 1.6 11 5.1-1-5-4-10-11-11z"/></svg>
        </button>
        <button class="action-btn save-btn" title="В базу знаний">
          <svg viewBox="0 0 24 24" width="14" height="14"><path d="M17 3H5c-1.11 0-2 .9-2 2v14c0 1.1.89 2 2 2h14c1.1 0 2-.9 2-2V7l-4-4zm-5 16c-1.66 0-3-1.34-3-3s1.34-3 3-3 3 1.34 3 3-1.34 3-3 3zm3-10H5V5h10v4z"/></svg>
        </button>
      </div>`;
  }
  
  msg.innerHTML = contentHtml + '<div class="message-time">' + time + '</div>';
  
  container.appendChild(msg);
  
  // Логика кнопок
  if (sender === 'bot') {
    const copyBtn = msg.querySelector('.copy-btn');
    const replyBtn = msg.querySelector('.reply-btn');
    const saveBtn = msg.querySelector('.save-btn');
    const input = document.getElementById('chat-input');

    if (copyBtn) {
      copyBtn.onclick = () => {
        navigator.clipboard.writeText(text).then(() => {
          showToast('Текст скопирован!');
        });
      };
    }

    if (replyBtn && input) {
      replyBtn.onclick = () => {
        input.focus();
      };
    }

    if (saveBtn) {
      saveBtn.onclick = async () => {
        showToast('Сохранение в базу...');
        try {
          const res = await fetch('/api/upload', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              text: text,
              core: currentCore,
              title: `Ответ_AI_${time}.txt`
            })
          });
          if (res.ok) {
            showToast('Успешно сохранено! ✅');
            loadDocuments();
          } else {
            showToast('Ошибка сохранения ❌');
          }
        } catch (e) {
          showToast('Ошибка сети ❌');
        }
      };
    }
  }

  container.scrollTop = container.scrollHeight;
}

function showTyping() {
  const container = document.getElementById('chat-messages');
  const typing = document.createElement('div');
  typing.className = 'typing-indicator';
  typing.id = 'typing';
  typing.innerHTML = '<span></span><span></span><span></span>';
  container.appendChild(typing);
  container.scrollTop = container.scrollHeight;
}

function hideTyping() {
  const el = document.getElementById('typing');
  if (el) el.remove();
}

function getRandomResponse() {
  return defaultResponses[Math.floor(Math.random() * defaultResponses.length)];
}

// ========== KNOWLEDGE BASE FILTER ==========
function filterKB(tab, category) {
  // Update active tab
  document.querySelectorAll('.kb-tab').forEach(t => t.classList.remove('active'));
  tab.classList.add('active');

  // Filter cards
  const cards = document.querySelectorAll('.kb-card');
  cards.forEach(card => {
    if (category === 'all' || card.dataset.category === category) {
      card.style.display = 'block';
      card.style.animation = 'msgAppear 0.4s ease';
    } else {
      card.style.display = 'none';
    }
  });
}

// Search in KB
const kbSearchInput = document.getElementById('kb-search-input');
if (kbSearchInput) {
  kbSearchInput.addEventListener('input', function() {
    const query = this.value.toLowerCase();
    const cards = document.querySelectorAll('.kb-card');
    cards.forEach(card => {
      const text = card.textContent.toLowerCase();
      card.style.display = text.includes(query) ? 'block' : 'none';
    });
  });
}

// ========== UPLOAD MODAL ==========
function showUploadModal() {
  document.getElementById('upload-modal').classList.add('active');
}

function closeModal(event) {
  if (event.target === event.currentTarget) {
    document.getElementById('upload-modal').classList.remove('active');
  }
}

function handleUpload(type) {
  document.getElementById('upload-modal').classList.remove('active');
  
  if (type === 'link') {
    showToast('Ввод ссылок пока в разработке 🔗');
    return;
  }

  // Создаем невидимый input для выбора реального файла
  const fileInput = document.createElement('input');
  fileInput.type = 'file';
  fileInput.accept = type === 'audio' ? 'audio/*' : type === 'video' ? 'video/*' : '.pdf,.doc,.docx,.txt';
  
  fileInput.onchange = async (e) => {
    const file = e.target.files[0];
    if (!file) return;
    
    showToast(`Загрузка: ${file.name}...`);
    
    const formData = new FormData();
    formData.append('file', file);
    formData.append('core', currentCore); 
    
    try {
      const response = await fetch('/api/upload', {
        method: 'POST',
        body: formData
      });
      
      const data = await response.json().catch(() => ({ error: 'Некорректный ответ сервера' }));
      
      if (response.ok) {
        showToast(data.message || 'Файл успешно загружен в базу!');
        loadDocuments(); // Перезагружаем список
      } else {
        const errorMsg = data.error || data.details || 'Ошибка при загрузке файла';
        showToast(`Ошибка сервера: ${errorMsg}`);
        console.error('Server error details:', data);
      }
    } catch (error) {
      console.error('Fetch error:', error);
      showToast('Сетевая ошибка при загрузке файла');
    }
  };
  
  fileInput.click();
}

// ========== LOAD DOCUMENTS FROM DB ==========
async function loadDocuments() {
  try {
    const response = await fetch('/api/documents');
    const docs = await response.json();
    updateKBUI(docs);
    updateRecentUI(docs);
  } catch (err) {
    console.error('Ошибка загрузки документов:', err);
  }
}

function updateKBUI(docs) {
  const container = document.getElementById('kb-scroll');
  if (!container) return;

  container.innerHTML = '';

  if (docs.length === 0) {
    container.innerHTML = '<div style="text-align:center; padding:40px; color:var(--text-secondary); opacity:0.6;">База знаний пока пуста. Загрузите первый файл!</div>';
    return;
  }

  docs.forEach(doc => {
    const card = document.createElement('div');
    card.className = 'kb-card';
    const isMedia = doc.title.toLowerCase().match(/\.(mp3|wav|ogg|m4a|mp4|mov|webm|flac)$/);
    const category = isMedia ? 'audio' : 'articles';
    card.dataset.category = category;

    const icon = isMedia ? '🎧' : '📄';
    const catLabel = isMedia ? 'Аудио/Видео' : 'Документ';

    card.innerHTML = `
      <div class="kb-card-header">
          <div class="kb-card-icon ${isMedia ? 'audio' : 'article'}">${icon}</div>
          <div class="kb-card-category">${catLabel}</div>
          <div onclick="deleteDocument(event, ${doc.id})" style="margin-left:auto; font-size:18px; opacity:0.3; cursor:pointer;">✕</div>
      </div>
      <div class="kb-card-title">${doc.title}</div>
      <div class="kb-card-preview">Материал из ядра «${doc.core}». Доступен для консультаций AI-помощника.</div>
      <div class="kb-card-footer">
          <div class="kb-card-date">ID: ${doc.id}</div>
          <div class="kb-card-tag">${doc.core}</div>
      </div>
    `;
    container.appendChild(card);
  });
}

function updateRecentUI(docs) {
  const container = document.querySelector('.home-scroll');
  if (!container) return;

  const sectionTitles = Array.from(container.querySelectorAll('.section-title'));
  const recentTitle = sectionTitles.find(t => t.textContent === 'Недавнее');
  
  if (recentTitle) {
    let next = recentTitle.nextElementSibling;
    while (next) {
      const current = next;
      next = next.nextElementSibling;
      current.remove();
    }

    const recentDocs = docs.slice(0, 4);
    
    if (recentDocs.length === 0) {
      const emptyMsg = document.createElement('div');
      emptyMsg.style.cssText = 'padding:20px; text-align:center; color:var(--text-secondary); font-size:13px; opacity:0.6;';
      emptyMsg.textContent = 'Нет недавних материалов';
      container.appendChild(emptyMsg);
    }

    recentDocs.forEach(doc => {
      const item = document.createElement('div');
      item.className = 'recent-item';
      item.onclick = () => navigateTo('kb');
      
      const isMedia = doc.title.toLowerCase().match(/\.(mp3|wav|ogg|m4a|mp4|mov|webm|flac)$/);
      const icon = isMedia ? '🎥' : '📄';
      const typeLabel = isMedia ? 'Медиа' : 'Текст';
      const iconClass = isMedia ? 'video' : 'article';
      
      item.innerHTML = `
        <div class="recent-icon ${iconClass}">${icon}</div>
        <div class="recent-text">
            <div class="recent-title">${doc.title}</div>
            <div class="recent-meta">${typeLabel} • ${doc.core}</div>
        </div>
        <div class="recent-time">new</div>
      `;
      container.appendChild(item);
    });
  }
}

async function deleteDocument(event, id) {
  event.stopPropagation();
  if (!confirm('Удалить этот документ из базы знаний?')) return;
  
  try {
    const response = await fetch(`/api/documents/${id}`, { method: 'DELETE' });
    if (response.ok) {
      showToast('Документ удален');
      loadDocuments();
    }
  } catch (err) {
    showToast('Ошибка при удалении');
  }
}

// Init
document.addEventListener('DOMContentLoaded', () => {
  loadDocuments();
  updateGreeting();
});


// ========== CREATE CONTENT ==========
function startCreate(type) {
  const labels = {
    post: 'Создание поста',
    presentation: 'Создание презентации',
    article: 'Создание статьи',
    ideas: 'Мозговой штурм',
    analysis: 'Анализ материала',
  };
  
  // Navigate to chat with context
  navigateTo('chat');
  
  setTimeout(() => {
    const greetings = {
      post: 'Помогу создать пост! 📱 Для какой платформы — Instagram, Telegram, или Facebook? И какую тему хочешь раскрыть?',
      presentation: 'Давай сделаем презентацию! 📊 Расскажи:\n• Тема и цель выступления\n• Аудитория\n• Сколько слайдов нужно?',
      article: 'Поможем написать статью! ✍️\n\n• Какая тема?\n• Какой объём — короткий пост или лонгрид?\n• Есть ли уже заметки или черновики?',
      ideas: 'Начинаем мозговой штурм! 💡\n\nНазови тему или направление, и я предложу идеи, структуру и неожиданные ракурсы. Готова?',
      analysis: 'Готова к анализу! 🔍\n\nЗагрузи текст или документ, и я:\n• Выделю ключевые идеи\n• Найду закономерности\n• Предложу структуру',
    };
    
    showTyping();
    setTimeout(() => {
      hideTyping();
      addMessage(greetings[type] || 'Чем помочь?', 'bot');
    }, 1000);
  }, 500);
}

// ========== TOAST ==========
function showToast(message) {
  const toast = document.getElementById('toast');
  toast.textContent = message;
  toast.classList.add('show');
  setTimeout(() => toast.classList.remove('show'), 2500);
}

// ========== GREETING ==========
function updateGreeting() {
  const hour = new Date().getHours();
  let greeting = 'Добрый день';
  if (hour < 6) greeting = 'Доброй ночи';
  else if (hour < 12) greeting = 'Доброе утро';
  else if (hour < 18) greeting = 'Добрый день';
  else greeting = 'Добрый вечер';
  
  const el = document.querySelector('.home-greeting');
  if (el) el.textContent = greeting;
}

updateGreeting();

// ========== KEYBOARD HANDLING ==========
document.addEventListener('keydown', function(e) {
  if (e.key === 'Escape') {
    document.getElementById('upload-modal').classList.remove('active');
  }
});
