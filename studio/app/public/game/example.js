// The example page of the game files: every control is one line of the player.
(() => {
  const WORDS = {
    en: {
      dir: 'ltr', other: 'العربية', play: 'Play', stop: 'Stop', scenes: 'Tracks', levels: 'How tense is it?', stingers: 'Short sounds', code: 'Put it in your game',
      codeWhy: 'Copy the web folder to your game, then these lines. The first play must come from a tap or a key press.',
      engines: 'In Godot or Unity', enginesWhy: 'The zip has a small script for each. It reads track.json and changes the level on the bar line. The steps are at the top of the script.',
      badge: 'A badge, if you like it', badgeWhy: 'For your game page or its credits. The pictures are in the badge folder of the zip.',
      calm: 'Calm', tense: 'Tense', fight: 'Fight', win: 'Win', lose: 'Lose', pickup: 'Pick-up', levelup: 'Level up',
      amount: 'From calm to fight', wait: 'Changes on the next bar', loading: 'Loading', facts: (l) => `${l.bpm} BPM${l.key ? `, ${l.key}` : ''}`,
      file: 'A browser cannot read the music files from a folder. Put this folder on a web server, or run "npx serve" in it.', failed: 'The music did not load. Check that every file of the web folder is there.',
    },
    ar: {
      dir: 'rtl', other: 'English', play: 'تشغيل', stop: 'إيقاف', scenes: 'الألحان', levels: 'كم التوتر؟', stingers: 'أصوات قصيرة', code: 'حطه في لعبتك',
      codeWhy: 'انسخ مجلد الويب للعبتك، وبعدين هذي الأسطر. أول تشغيل لازم يكون من لمسة أو زر.',
      engines: 'في Godot أو Unity', enginesWhy: 'في ملف zip سكربت صغير لكل واحد منها. يقرا track.json ويغيّر الدرجة مع بداية المازورة، والخطوات مكتوبة في أوله.',
      badge: 'شارة، لو تعجبك', badgeWhy: 'لصفحة لعبتك أو شاشة الشكر. الصور في مجلد badge داخل ملف zip.',
      calm: 'هادي', tense: 'متوتر', fight: 'قتال', win: 'فوز', lose: 'خسارة', pickup: 'جمع شي', levelup: 'مستوى جديد',
      amount: 'من هادي إلى قتال', wait: 'يتغير مع المازورة الجاية', loading: 'لحظة، يحمّل', facts: (l) => `السرعة ${l.bpm}`,
      file: 'المتصفح ما يقدر يقرا ملفات الموسيقى من مجلد. ارفع المجلد على موقع، أو شغّل فيه "npx serve".', failed: 'الموسيقى ما تحمّلت. تأكد إن كل ملفات مجلد الويب موجودة.',
    },
  };
  const $ = (id) => document.getElementById(id);
  const asked = new URLSearchParams(location.search).get('lang') || navigator.language || 'en';
  let lang = asked.toLowerCase().startsWith('ar') ? 'ar' : 'en';
  let list = null; let playing = false; let change = 0;
  const music = window.ShawarmaPlayer.create('track.json');
  const LEVELS = ['calm', 'tense', 'fight'];

  const press = (box, name) => { for (const b of box.querySelectorAll('button')) b.setAttribute('aria-pressed', String(b.dataset.name === name)); };
  const wait = (r) => { if (r && playing) { change = r.at; $('say').textContent = WORDS[lang].wait; } };
  const problem = (text) => { $('problem').textContent = text; $('problem').hidden = !text; };
  const run = (f) => async () => { try { problem(''); await f(); } catch { problem(WORDS[lang].failed); } };

  const buttons = (box, names, label, act) => {
    const row = box.querySelector('.row');
    row.replaceChildren(...names.map((name) => {
      const b = document.createElement('button');
      b.type = 'button'; b.dataset.name = name; b.textContent = label(name); b.addEventListener('click', run(() => act(name)));
      return b;
    }));
    box.hidden = !names.length;
  };
  const setLevel = (x) => {
    $('amount').value = x;
    press($('levels'), LEVELS[Math.round(x * 2)]);
    wait(music.setIntensity(x));
  };
  const start = async (name) => {
    $('play').textContent = WORDS[lang].loading;
    try { await music.play(name); playing = true; press($('scenes'), music.playing); } finally { words(); }
  };

  function words() {
    const w = WORDS[lang];
    document.documentElement.lang = lang; document.documentElement.dir = w.dir;
    for (const e of document.querySelectorAll('[data-t]')) e.textContent = w[e.dataset.t];
    $('lang').textContent = w.other; $('play').textContent = playing ? w.stop : w.play; $('amount').setAttribute('aria-label', w.amount);
    if (!list) return;
    $('title').textContent = document.title = list.title; $('facts').textContent = w.facts(list);
    for (const b of document.querySelectorAll('#levels button, #stingers button')) b.textContent = w[b.dataset.name];
    const first = Object.keys(list.tracks)[0]; const more = Object.keys(list.tracks)[1];
    $('snippet').textContent = [
      '<script src="web/shawarma-player.js"></script>', '<script>', "  const music = ShawarmaPlayer.create('web/track.json');",
      "  startButton.onclick = () => music.play();",
      ...(list.tracks[first].layers.length > 1 ? ['  music.setIntensity(0.5); // 0 calm, 0.5 tense, 1 fight'] : []),
      ...(more ? [`  music.crossfadeTo('${more}');`] : []),
      ...(list.stingers ? ["  music.stinger('win'); // lose, pickup, levelup"] : []),
      '  music.stop();', '</script>'].join('\n');
    const leveled = list.tracks[first].layers.length > 1;
    const scene = more && JSON.stringify(list.tracks[more].title || more);
    $('godot').textContent = ['# godot/shawarma_music.gd on a node called Music', ...(leveled ? ['$Music.set_level("tense")'] : []), ...(more ? [`$Music.play(${scene})`] : []), '$Music.play_short("win")'].join('\n');
    $('unity').textContent = ['// unity/ShawarmaMusic.cs on a GameObject', 'var music = GetComponent<ShawarmaMusic>();', ...(leveled ? ['music.SetLevel("tense");'] : []), ...(more ? [`music.Play(${scene});`] : []), 'music.PlayShort("win");'].join('\n');
  }

  // the four dots follow the beat on the sound's own clock
  let origin = 0;
  const tick = () => {
    const now = music.context ? music.context.currentTime : 0;
    if (change && now >= change) { change = 0; $('say').textContent = ''; }
    const t = list && playing && list.tracks[music.playing];
    if (playing && !music.playing) { playing = false; words(); }
    const beat = t ? Math.floor((((now - origin) / (t.frames / 48000)) * t.bars * t.beats)) % t.beats : -1;
    [...$('beats').querySelectorAll('i')].forEach((d, i) => d.classList.toggle('on', i === beat));
    requestAnimationFrame(tick);
  };

  $('lang').addEventListener('click', () => { lang = lang === 'en' ? 'ar' : 'en'; words(); });
  $('play').addEventListener('click', run(async () => {
    if (playing) { music.stop(); playing = false; words(); return; }
    await start(); origin = music.context.currentTime + 0.06;
  }));
  $('amount').addEventListener('input', (e) => setLevel(Number(e.target.value)));
  window.shawarmaExample = music;
  words();
  if (location.protocol === 'file:') problem(WORDS[lang].file);
  fetch('track.json').then((r) => r.json()).then((l) => {
    list = l;
    const names = Object.keys(l.tracks);
    buttons($('scenes'), names.length > 1 ? names : [], (n) => l.tracks[n].title || n, async (n) => {
      if (!playing) { await start(n); origin = music.context.currentTime + 0.06; return; }
      const r = await music.crossfadeTo(n);
      wait(r); press($('scenes'), n); if (r) setTimeout(() => { origin = r.at; }, (r.at - music.context.currentTime) * 1000);
    });
    buttons($('levels'), l.tracks[names[0]].layers.length > 1 ? LEVELS : [], (n) => n, (n) => setLevel(LEVELS.indexOf(n) / 2));
    press($('levels'), 'calm');
    buttons($('stingers'), Object.keys(l.stingers || {}), (n) => n, async (n) => { await music.stinger(n); });
    words();
  }).catch(() => problem(WORDS[lang][location.protocol === 'file:' ? 'file' : 'failed'])).finally(() => document.documentElement.classList.remove('wait'));
  requestAnimationFrame(tick);
})();
