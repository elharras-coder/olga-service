let currentScreen = 'welcome';
let currentCore = 'Психология'; // По умолчанию

function startCoreChat(core) {
  currentCore = core;
  const badge = document.getElementById('active-core-badge');
  const header = document.querySelector('.chat-header');
  const status = document.getElementById('chat-status');

  if (badge) {
    badge.textContent = core;
    badge.className = 'core-badge ' + (core === 'Психология' ? 'psychology' : 'esoterica');
  }
  
  if (header) {
    header.className = 'chat-header ' + (core === 'Психология' ? 'psychology' : 'esoterica');
  }

  if (status) {
    status.textContent = 'активно ядро: ' + core;
  }

  // Очистим чат при смене ядра (или можно оставить)
  // document.getElementById('chat-messages').innerHTML = '';
  // addMessage(`Запущено ядро «${core}». Чем могу помочь?`, 'bot');

  navigateTo('chat');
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
    setTimeout(() => {
      const msgs = document.getElementById('chat-messages');
      msgs.scrollTop = msgs.scrollHeight;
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
        core: currentCore 
      })
    });
    const data = await response.json();
    hideTyping();
    if (data.reply) {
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

function addMessage(text, sender) {
  const container = document.getElementById('chat-messages');
  const msg = document.createElement('div');
  msg.className = 'message ' + sender;
  
  const now = new Date();
  const time = now.getHours().toString().padStart(2, '0') + ':' + 
               now.getMinutes().toString().padStart(2, '0');
  
  msg.innerHTML = text.replace(/\n/g, '<br>') + 
    '<div class="message-time">' + time + '</div>';
  
  container.appendChild(msg);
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
