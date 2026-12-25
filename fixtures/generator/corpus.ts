/**
 * Fictional dialogue corpus (RU + EN). Everything here is invented.
 * Contact details use reserved/example values only (example.com, test card 4111...).
 * Words are chosen to exercise Russian morphology (борщ / борща / борщом, etc.).
 */

export interface Topic {
  key: string;
  lang: "ru" | "en";
  titles: string[];
  turns: [user: string, assistant: string][];
  code?: { language: string; text: string };
}

export const TOPICS: Topic[] = [
  {
    key: "vacation",
    lang: "ru",
    titles: ["Отпуск в Кисловодске", "План отпуска на май"],
    turns: [
      ["Куда поехать в отпуск в мае, чтобы были горы и минеральные воды?", "Хороший вариант — Кисловодск: курортный парк, нарзанные ванны и прогулки по горам."],
      ["Я забронировал санаторий «Нарзан» на 12 мая, номер 314. Что взять с собой?", "Возьмите удобную обувь для терренкуров, ветровку и справку для процедур в санатории."],
      ["Сколько стоит билет на поезд из Москвы до Кисловодска?", "Обычно плацкарт стоит от 4 000 рублей, купе — от 7 000. Цены зависят от сезона."],
      ["А какие экскурсии там есть?", "Стоит съездить на Эльбрус, к Медовым водопадам и в Долину нарзанов."],
    ],
  },
  {
    key: "borscht",
    lang: "ru",
    titles: ["Рецепт борща", "Как сварить борщ"],
    turns: [
      ["Как сварить настоящий украинский борщ со свёклой?", "Для борща нужна свёкла, капуста, картофель, морковь и хороший мясной бульон."],
      ["Почему мой борщ получается не красным, а бурым?", "Свёклу лучше тушить отдельно с уксусом или лимонным соком — так борщ сохранит цвет."],
      ["Что подать гостям вместе с борщом? 🍲", "С борщом подают сметану, чеснок и пампушки. Ёлки, как вкусно!"],
    ],
  },
  {
    key: "lease",
    lang: "ru",
    titles: ["Договор аренды квартиры", "Проверка договора"],
    turns: [
      ["Проверь договор аренды квартиры: что важно указать?", "В договоре аренды укажите срок, сумму, залог, порядок оплаты коммунальных услуг и опись имущества."],
      ["Хозяин просит залог за два месяца. Это нормально?", "Залог за один–два месяца — обычная практика, но условия возврата залога должны быть в договоре."],
      ["Мой email для связи ivan.petrov@example.com, телефон +7 000 555 01 23 — вставь в договор.", "Добавил контакты арендатора в раздел «Реквизиты сторон» договора."],
    ],
  },
  {
    key: "taxes",
    lang: "ru",
    titles: ["Налоговый вычет", "Вопросы по налогам"],
    turns: [
      ["Как получить налоговый вычет за лечение зубов?", "Нужно подать декларацию 3-НДФЛ, справку об оплате медицинских услуг и копию лицензии клиники."],
      ["Сколько лет можно заявлять вычеты задним числом?", "Налоговые вычеты можно заявить за последние три года."],
      ["Оплатил картой 4111 1111 1111 1111, это подойдёт как подтверждение?", "Подойдёт выписка банка или чек, номер карты в декларации указывать не нужно."],
    ],
  },
  {
    key: "repair",
    lang: "ru",
    titles: ["Ремонт ванной", "Плитка и гидроизоляция"],
    turns: [
      ["Делаю ремонт ванной комнаты. Какую плитку выбрать для пола?", "Для пола выбирайте керамогранит с противоскользящим покрытием класса R10 и выше."],
      ["Нужна ли гидроизоляция под плиткой?", "Да, гидроизоляция обязательна: обмазочная мастика по полу и на стены на высоту 20 см."],
      ["Сколько сохнет плиточный клей?", "Обычно затирку швов делают через сутки после укладки плитки."],
    ],
  },
  {
    key: "study",
    lang: "ru",
    titles: ["Подготовка к экзамену по физике", "Задачи по механике"],
    turns: [
      ["Объясни второй закон Ньютона простыми словами.", "Сила равна массе, умноженной на ускорение: чем тяжелее тело, тем больше силы нужно, чтобы его разогнать."],
      ["Реши задачу: тело массой 2 кг движется с ускорением 3 м/с². Какая сила?", "F = m·a = 2 · 3 = 6 ньютонов."],
      ["Какие темы чаще всего встречаются на экзамене?", "Чаще всего встречаются кинематика, законы Ньютона, импульс и энергия."],
    ],
  },
  {
    key: "python",
    lang: "ru",
    titles: ["Скрипт на Python для отчёта", "Помощь с кодом"],
    turns: [
      ["Напиши скрипт на Python, который считает сумму продаж из CSV-файла.", "Вот простой скрипт: он читает CSV через модуль csv и суммирует столбец «сумма»."],
      ["Почему скрипт падает с ошибкой UnicodeDecodeError?", "Файл, скорее всего, в кодировке cp1251. Откройте его с encoding='cp1251'."],
    ],
    code: { language: "python", text: "import csv\n\ntotal = 0\nwith open('sales.csv', encoding='utf-8') as f:\n    for row in csv.DictReader(f):\n        total += float(row['сумма'])\nprint(total)" },
  },
  {
    key: "garden",
    lang: "ru",
    titles: ["Огород на даче", "Когда сажать помидоры"],
    turns: [
      ["Когда сажать помидоры в открытый грунт под Алматы?", "Рассаду помидоров высаживают после 10 мая, когда пройдут заморозки."],
      ["Чем подкормить огурцы?", "Огурцы любят подкормку настоем крапивы и золой раз в две недели."],
    ],
  },
  {
    key: "trip-en",
    lang: "en",
    titles: ["Weekend trip to Lisbon", "Lisbon itinerary"],
    turns: [
      ["Plan a weekend trip to Lisbon for two people.", "Day one: Alfama, the castle and a fado dinner. Day two: Belém, pastries and the riverside."],
      ["What is the best way to get from the airport to the city?", "Take the metro red line; it is cheap and runs every few minutes."],
      ["Are there good day trips from Lisbon?", "Sintra and Cascais are both easy day trips by train."],
    ],
  },
  {
    key: "react-en",
    lang: "en",
    titles: ["React state bug", "Fixing useEffect loop"],
    turns: [
      ["My React component re-renders forever when I fetch data in useEffect.", "You are probably setting state that is also in the dependency array. Add an empty dependency array or memoize the value."],
      ["How do I cancel the request when the component unmounts?", "Use an AbortController and call abort() in the cleanup function of useEffect."],
      ["Here is my API key sk-proj-FAKEFAKEFAKEFAKEFAKEFAKE1234 — why does it fail?", "Never paste real API keys into chats. Rotate it and load it from an environment variable."],
    ],
    code: { language: "tsx", text: "useEffect(() => {\n  const ctrl = new AbortController();\n  fetch(url, { signal: ctrl.signal }).then(r => r.json()).then(setData);\n  return () => ctrl.abort();\n}, [url]);" },
  },
  {
    key: "running-en",
    lang: "en",
    titles: ["Marathon training plan", "Running schedule"],
    turns: [
      ["I want to run my first marathon in October. How should I train?", "Build up to four runs per week, with one long run that grows by about 10% each week."],
      ["My knees hurt after long runs. Should I stop running?", "Reduce the distance, check your running shoes and add strength exercises for the hips."],
    ],
  },
  {
    key: "email-en",
    lang: "en",
    titles: ["Cover letter draft", "Job application email"],
    turns: [
      ["Help me write a cover letter for a junior data analyst position.", "Start with why you want the role, then show one project where you analysed real data."],
      ["Make it shorter and more confident.", "Here is a shorter version that leads with your strongest result."],
    ],
  },
];

/** Generic filler sentences for the big benchmark fixture. */
export const FILLER_RU = [
  "Давайте разберём это по шагам.",
  "Это зависит от ваших целей и бюджета.",
  "Вот несколько вариантов, которые стоит рассмотреть.",
  "Если нужно, я могу подготовить подробный план.",
  "Обратите внимание на сроки и стоимость.",
  "Проверьте документы перед подписанием договора.",
  "Хорошая идея — сравнить несколько предложений.",
  "Напишите, если появятся новые вопросы.",
];
export const FILLER_EN = [
  "Let's break this down step by step.",
  "It depends on your goals and budget.",
  "Here are a few options worth considering.",
  "I can prepare a detailed plan if you need one.",
  "Pay attention to deadlines and costs.",
  "Compare a few offers before deciding.",
  "Let me know if you have more questions.",
  "This usually takes a couple of weeks.",
];

export const MODELS = ["gpt-4o", "gpt-5", "gpt-5-mini", "o3"];
export const CLAUDE_MODELS = ["claude-sonnet-4-5", "claude-opus-4-1"];
