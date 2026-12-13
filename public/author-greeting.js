(() => {
  const greetings = document.querySelectorAll('[data-author-greeting]');
  const greeting = greetings[0];
  if (!greeting) return;

  const pick = (phrases) => phrases[Math.floor(Math.random() * phrases.length)];
  const normalizeHost = (hostname) => hostname.toLowerCase().replace(/^www\./u, '');
  const referrer = URL.canParse(document.referrer) ? new URL(document.referrer) : null;
  const from = referrer && /^https?:$/u.test(referrer.protocol) ? normalizeHost(referrer.hostname) : '';
  const internal = from && (from === normalizeHost(location.hostname) || from === greeting.dataset.siteHost);
  const friends = new Map(JSON.parse(greeting.dataset.friends));
  const friend = from && !internal ? friends.get(from) : undefined;
  const sessionKey = 'melos-author-greeting';
  const visitedKey = 'melos-visited';

  let previousGreeting;
  let hasVisited = false;
  try {
    if (internal) previousGreeting = sessionStorage.getItem(sessionKey);
    hasVisited = localStorage.getItem(visitedKey) === '1';
  } catch {
    // Greeting still works when browser storage is unavailable.
  }

  const message = friend
    ? pick([`好久不见，${friend}`, `欢迎再次回来，${friend}`, `很高兴见到你，${friend}`, `${friend}，今天也来坐坐呀`])
    : previousGreeting || (hasVisited
      ? pick(['欢迎回来', '又见面啦', '很高兴你又来坐坐'])
      : pick(['欢迎来坐坐', '很高兴遇见你', '随便逛逛，有空再来']));

  greetings.forEach(element => { element.textContent = message; });
  try {
    sessionStorage.setItem(sessionKey, message);
    localStorage.setItem(visitedKey, '1');
  } catch {
    // The current greeting does not depend on persistence.
  }
})();
