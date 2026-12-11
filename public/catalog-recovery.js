/* Optional read-only service for the public catalogue while the main project is paused. */
(() => {
  const config = window.RUNTIME_CONFIG?.publicCatalog;
  if (!config?.url || !config?.publishableKey || !window.supabase) return;

  const client = window.supabase.createClient(config.url, config.publishableKey, {
    auth: {persistSession: false, autoRefreshToken: false, detectSessionInUrl: false}
  });
  const onlineSections = new Set(['profile', 'community', 'chat', 'atmosphere', 'voting', 'directors', 'campus']);
  const profileId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/iu;
  const renderSite = render;
  let profileRequest;
  let bootstrapVersion = 0;

  document.documentElement.dataset.catalogReadOnly = '';

  function sourceHref(value) {
    try {
      const url = new URL(value);
      if (['https:', 'http:'].includes(url.protocol) && !url.username && !url.password) return url.href;
    } catch {}
    return '';
  }

  function teacherSourceBadge(entry) {
    const url = sourceHref(entry.source_url);
    return url ? `<a class="sourceBadge" href="${esc(url)}" target="_blank" rel="noopener noreferrer">Источник сведений ↗</a>` : '';
  }

  function readOnlyMessage() {
    toast('Вход и оценки временно недоступны. Справочник открыт для просмотра.');
  }

  function directoryNotice() {
    const heading = document.querySelector('#app .directoryHeading');
    if (!heading) return;
    const notice = heading.querySelector('[data-catalog-availability]');
    const {schools, teachers} = state.catalogStats || {};
    if (Number.isSafeInteger(schools) && Number.isSafeInteger(teachers) &&
        !heading.querySelector('.searchCatalogCount')) {
      const count = document.createElement('small');
      count.className = 'searchCatalogCount';
      count.textContent = `${schools.toLocaleString('ru')} школ · ${teachers.toLocaleString('ru')} учителей в базе`;
      heading.insertBefore(count, notice);
    }
    if (notice) return;
    const status = document.createElement('p');
    status.dataset.catalogAvailability = '';
    status.className = 'muted';
    status.textContent = 'Справочник открыт для просмотра. Вход и оценки временно недоступны.';
    heading.append(status);
  }

  function profileMarkup({kind, record, school}) {
    const teacher = kind === 'teacher';
    const description = teacher
      ? [...new Set([record.subject, record.staff_role].filter(Boolean))].join(' · ')
      : (record.address || [...new Set([record.region, record.city].filter(Boolean))].join(' · '));
    const back = teacher ? 'teachers' : 'schools';
    const subtitle = teacher && school ? `<p class="muted">${esc(school.name)}</p>` : '';
    const date = record.checked_on && Number.isFinite(Date.parse(record.checked_on))
      ? new Intl.DateTimeFormat('ru-RU', {dateStyle: 'long', timeZone: 'UTC'}).format(new Date(record.checked_on)) : '';
    const source = teacherSourceBadge(record);
    return `<div class="page wrap detail">
      <button type="button" class="soft back" onclick="backToPrevious('${back}')">← Назад к поиску</button>
      <section class="profileHero" aria-labelledby="archiveProfileTitle">
        <div class="profileTop">
          <div class="avatar" aria-hidden="true">${teacher ? esc(initials(record.name)) : '⌂'}</div>
          <div class="profileTitle">
            <h1 id="archiveProfileTitle" tabindex="-1">${esc(record.name)}</h1>
            ${description ? `<p class="muted">${esc(description)}</p>` : ''}${subtitle}
          </div>
          <div class="profileActions">
            ${teacher
              ? (school ? `<button type="button" class="soft" onclick="openSchool('${esc(school.id)}')">Открыть школу</button>` : '')
              : `<button type="button" class="primary" onclick="showSchoolTeachers('${esc(record.id)}')">Учителя школы</button>`}
          </div>
        </div>
      </section>
      ${teacher && (source || date) ? `<section class="panel"><h2>Источник сведений</h2>
        ${date ? `<p class="muted">Дата сверки — ${esc(date)}</p>` : ''}
        ${source}
      </section>` : ''}
    </div>`;
  }

  async function openProfile(kind, value) {
    const id = String(value).toLowerCase();
    const target = kind + '/' + id;
    const current = currentRouteName();
    const nextRoute = kind === 'teacher' ? 'teachers' : 'schools';
    if (current !== target && profileId.test(id)) history.pushState({page: target, from: current}, '', '#' + target);
    profileRequest?.abort();
    const renderMessage = (title, message) => {
      $('#app').innerHTML = lifeFrame(`<div class="accountEmpty">
        <h1>${title}</h1><p class="muted">${message}</p>
        <button type="button" class="soft" onclick="backToPrevious('${nextRoute}')">К поиску</button>
      </div>`);
    };
    setActive(nextRoute);
    if (!profileId.test(id)) {
      renderMessage('Ссылка на профиль недействительна', 'Откройте поиск и найдите карточку по названию или имени.');
      return;
    }

    const request = new AbortController();
    profileRequest = request;
    const active = () => profileRequest === request && currentRouteName() === target && !request.signal.aborted;
    $('#app').innerHTML = lifeFrame('<div class="accountPanel" role="status">Загружаем профиль…</div>');
    try {
      const result = await client.rpc('recovery_profile', {p_kind: kind, p_id: id})
        .abortSignal(AbortSignal.any([request.signal, AbortSignal.timeout(8000)]));
      if (!active()) return;
      if (result.error) throw result.error;
      if (!result.data) {
        renderMessage('Карточка по этой ссылке недоступна', 'Найдите учителя или школу по имени в справочнике.');
        return;
      }
      const {record, school} = result.data;
      if (school) catalogCache('schools', [school]);
      catalogCache(kind === 'teacher' ? 'teachers' : 'schools', [record]);
      $('#app').innerHTML = profileMarkup(result.data);
      $('#archiveProfileTitle').focus({preventScroll: true});
      window.scrollTo({top: 0, behavior: 'instant'});
    } catch {
      if (active()) {
        $('#app').innerHTML = lifeFrame('<div class="accountEmpty"><h1>Не удалось загрузить карточку</h1><button type="button" class="soft" onclick="render()">Повторить</button></div>');
      }
    }
  }

  openTeacher = id => openProfile('teacher', id);
  openSchool = id => openProfile('school', id);
  openAuth = readOnlyMessage;
  openCatalogRequest = readOnlyMessage;
  verificationBadge = teacherSourceBadge;
  if (typeof campusDecoratePage === 'function') campusDecoratePage = function () {};

  render = function () {
    const [kind, id] = currentRouteName().split('/');
    if (id && ['teacher', 'school'].includes(kind)) return openProfile(kind, id);
    profileRequest?.abort();
    if (onlineSections.has(kind)) {
      setActive(kind);
      $('#app').innerHTML = lifeFrame(`<div class="accountEmpty">
        <h1>Раздел временно недоступен</h1><p class="muted">Поиск учителей и школ работает.</p>
        <button type="button" class="primary" onclick="directoryOpen()">Открыть справочник</button>
      </div>`);
      return;
    }
    renderSite();
    requestAnimationFrame(directoryNotice);
  };

  loadData = async function () {
    state.db = client;
    state.user = null;
    state.loading = false;
    state.demoMode = false;
    state.catalogError = null;
    account();
    render();
    const version = ++bootstrapVersion;
    const region = preferredRegion() || '';
    try {
      const result = await client.rpc('catalog_bootstrap', {p_region: region})
        .abortSignal(AbortSignal.timeout(8000));
      if (!result.error && result.data && version === bootstrapVersion && region === (preferredRegion() || '')) {
        catalogApplyBootstrap(result.data);
        if (currentRouteName() === 'regions') render();
        else directoryNotice();
      }
    } catch {}
  };
})();
