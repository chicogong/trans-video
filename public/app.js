/* ============================================================
   Trans-Video — 视频翻译配音 前端逻辑
   纯 vanilla JS，无框架、无外部依赖
   ============================================================ */
(function () {
  'use strict';

  /* ---------- 常量配置 ---------- */
  var POLL_INTERVAL = 2000; // 轮询间隔 (ms)
  var MAX_POLL_FAILURES = 4; // 连续轮询失败上限
  var TOTAL_STEPS = 7;

  var LANGS = [
    { code: 'zh', name: '中文' },
    { code: 'en', name: '英语' },
    { code: 'ja', name: '日语' },
    { code: 'ko', name: '韩语' },
    { code: 'fr', name: '法语' },
    { code: 'de', name: '德语' },
    { code: 'es', name: '西班牙语' },
    { code: 'ru', name: '俄语' },
    { code: 'ar', name: '阿拉伯语' }
  ];

  var VOICES = [
    { id: 'default_voice', name: '默认男声' },
    { id: 'zh-female', name: '中文女声' },
    { id: 'zh-male', name: '中文男声' },
    { id: 'en-female', name: '英文女声' },
    { id: 'en-male', name: '英文男声' }
  ];

  var STATE_LABELS = {
    queued: '排队中',
    processing: '处理中',
    done: '已完成',
    error: '失败'
  };

  // 7 步流程的简短名称（用于步骤清单回退展示）
  var STEP_NAMES = [
    '提取音频',
    '语音识别',
    '机器翻译',
    'AI 配音',
    '音轨合成',
    '音视频混流',
    '生成字幕'
  ];

  /* ---------- 运行时状态 ---------- */
  var pollTimer = null;
  var pollFailures = 0;
  var activeJobId = null;
  var selectedFile = null;

  /* ---------- DOM 引用 ---------- */
  var $ = function (id) {
    return document.getElementById(id);
  };

  var views = {
    form: $('view-form'),
    progress: $('view-progress'),
    result: $('view-result'),
    error: $('view-error')
  };

  var dom = {
    form: $('upload-form'),
    dropzone: $('dropzone'),
    fileInput: $('file-input'),
    dropEmpty: $('dropzone-empty'),
    dropFile: $('dropzone-file'),
    fileName: $('file-name'),
    fileSize: $('file-size'),
    fileClear: $('file-clear'),
    sourceLang: $('source-lang'),
    targetLang: $('target-lang'),
    voiceId: $('voice-id'),
    swapLang: $('swap-lang'),
    formError: $('form-error'),
    submitBtn: $('submit-btn'),

    progressFile: $('progress-file'),
    stateBadge: $('state-badge'),
    stepText: $('step-text'),
    progressFill: $('progress-fill'),
    progressLabel: $('progress-label'),
    progressPercent: $('progress-percent'),
    stepsList: $('steps-list'),
    netWarning: $('net-warning'),

    resultFile: $('result-file'),
    resultVideo: $('result-video'),
    textSrc: $('text-src'),
    textTgt: $('text-tgt'),
    dlVideo: $('dl-video'),
    dlAudio: $('dl-audio'),
    dlSubtitle: $('dl-subtitle'),
    resultAgain: $('result-again'),
    errorMessage: $('error-message'),
    errorRetry: $('error-retry'),

    jobsList: $('jobs-list'),
    refreshJobs: $('refresh-jobs')
  };

  /* ============================================================
     工具函数
     ============================================================ */

  /** 安全文本写入，避免 HTML 注入 */
  function setText(el, value) {
    el.textContent = value == null ? '' : String(value);
  }

  /** 字节数 → 可读体积 */
  function formatBytes(bytes) {
    if (!bytes && bytes !== 0) return '';
    var units = ['B', 'KB', 'MB', 'GB'];
    var i = 0;
    var n = bytes;
    while (n >= 1024 && i < units.length - 1) {
      n /= 1024;
      i += 1;
    }
    return (i === 0 ? n : n.toFixed(1)) + ' ' + units[i];
  }

  /** file_size_mb 数字 → 可读体积 */
  function formatMb(mb) {
    if (mb == null || isNaN(mb)) return '';
    var n = Number(mb);
    if (n >= 1024) return (n / 1024).toFixed(2) + ' GB';
    return n.toFixed(n < 10 ? 2 : 1) + ' MB';
  }

  /** 时间戳 / 字符串 → 本地时间 */
  function formatTime(value) {
    if (!value) return '';
    var d = new Date(typeof value === 'number' ? value : String(value));
    if (isNaN(d.getTime())) return String(value);
    var pad = function (x) {
      return x < 10 ? '0' + x : '' + x;
    };
    return (
      pad(d.getMonth() + 1) +
      '-' +
      pad(d.getDate()) +
      ' ' +
      pad(d.getHours()) +
      ':' +
      pad(d.getMinutes())
    );
  }

  /** 语言代码 → 中文名 */
  function langName(code) {
    for (var i = 0; i < LANGS.length; i++) {
      if (LANGS[i].code === code) return LANGS[i].name;
    }
    return code || '—';
  }

  /** 数值约束到 0–100 整数 */
  function clampPercent(value) {
    var n = Number(value);
    if (isNaN(n)) return 0;
    if (n < 0) return 0;
    if (n > 100) return 100;
    return Math.round(n);
  }

  /** 显示某个视图，隐藏其余 */
  function showView(name) {
    Object.keys(views).forEach(function (key) {
      views[key].hidden = key !== name;
    });
  }

  /* ============================================================
     初始化
     ============================================================ */

  function populateSelect(select, items, valueKey, labelKey, defaultValue) {
    var frag = document.createDocumentFragment();
    items.forEach(function (item) {
      var opt = document.createElement('option');
      opt.value = item[valueKey];
      opt.textContent = item[labelKey] + '（' + item[valueKey] + '）';
      if (item[valueKey] === defaultValue) opt.selected = true;
      frag.appendChild(opt);
    });
    select.appendChild(frag);
  }

  function initSelects() {
    populateSelect(dom.sourceLang, LANGS, 'code', 'name', 'zh');
    populateSelect(dom.targetLang, LANGS, 'code', 'name', 'en');
    populateSelect(dom.voiceId, VOICES, 'id', 'name', 'default_voice');
  }

  /* ============================================================
     文件选择 / 拖拽
     ============================================================ */

  function setFile(file) {
    selectedFile = file || null;
    if (selectedFile) {
      setText(dom.fileName, selectedFile.name);
      setText(
        dom.fileSize,
        formatBytes(selectedFile.size) +
          (selectedFile.type ? ' · ' + selectedFile.type : '')
      );
      dom.dropEmpty.hidden = true;
      dom.dropFile.hidden = false;
      dom.dropzone.classList.add('has-file');
    } else {
      dom.fileInput.value = '';
      dom.dropEmpty.hidden = false;
      dom.dropFile.hidden = true;
      dom.dropzone.classList.remove('has-file');
    }
  }

  function isVideoFile(file) {
    if (!file) return false;
    if (file.type && file.type.indexOf('video/') === 0) return true;
    // 部分容器（如 .mkv）浏览器可能不带 MIME，按扩展名兜底
    return /\.(mp4|mov|mkv|webm|avi|flv|wmv|m4v|mpeg|mpg|ts)$/i.test(file.name);
  }

  function initDropzone() {
    // 点击触发文件选择
    dom.dropzone.addEventListener('click', function (e) {
      if (e.target === dom.fileClear || dom.dropzone.classList.contains('has-file')) {
        return;
      }
      dom.fileInput.click();
    });

    dom.dropzone.addEventListener('keydown', function (e) {
      if ((e.key === 'Enter' || e.key === ' ') && !dom.dropzone.classList.contains('has-file')) {
        e.preventDefault();
        dom.fileInput.click();
      }
    });

    dom.fileInput.addEventListener('change', function () {
      if (dom.fileInput.files && dom.fileInput.files[0]) {
        handleIncomingFile(dom.fileInput.files[0]);
      }
    });

    dom.fileClear.addEventListener('click', function (e) {
      e.stopPropagation();
      setFile(null);
      clearFormError();
    });

    // 拖拽高亮
    ['dragenter', 'dragover'].forEach(function (evt) {
      dom.dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        dom.dropzone.classList.add('dragover');
      });
    });

    ['dragleave', 'drop'].forEach(function (evt) {
      dom.dropzone.addEventListener(evt, function (e) {
        e.preventDefault();
        e.stopPropagation();
        if (evt === 'dragleave' && dom.dropzone.contains(e.relatedTarget)) {
          return;
        }
        dom.dropzone.classList.remove('dragover');
      });
    });

    dom.dropzone.addEventListener('drop', function (e) {
      var dt = e.dataTransfer;
      if (dt && dt.files && dt.files[0]) {
        handleIncomingFile(dt.files[0]);
      }
    });

    // 阻止整页拖放误触
    window.addEventListener('dragover', function (e) {
      e.preventDefault();
    });
    window.addEventListener('drop', function (e) {
      e.preventDefault();
    });
  }

  function handleIncomingFile(file) {
    if (!isVideoFile(file)) {
      showFormError('请选择视频文件（MP4 / MOV / MKV 等）。');
      setFile(null);
      return;
    }
    clearFormError();
    setFile(file);
  }

  /* ============================================================
     表单错误提示
     ============================================================ */

  function clearFormError() {
    dom.formError.hidden = true;
    dom.formError.innerHTML = '';
  }

  /** 显示单条错误文本 */
  function showFormError(message) {
    dom.formError.innerHTML = '';
    var strong = document.createElement('strong');
    strong.textContent = '⚠ ';
    var span = document.createElement('span');
    span.textContent = message;
    dom.formError.appendChild(strong);
    dom.formError.appendChild(span);
    dom.formError.hidden = false;
  }

  /** 显示多条错误（数组） */
  function showFormErrors(messages) {
    dom.formError.innerHTML = '';
    var title = document.createElement('strong');
    title.textContent = '请修正以下问题：';
    dom.formError.appendChild(title);
    var ul = document.createElement('ul');
    messages.forEach(function (msg) {
      var li = document.createElement('li');
      // 错误项可能是字符串或 {field,message} 对象
      if (msg && typeof msg === 'object') {
        li.textContent =
          (msg.field ? msg.field + '：' : '') +
          (msg.message || msg.error || JSON.stringify(msg));
      } else {
        li.textContent = String(msg);
      }
      ul.appendChild(li);
    });
    dom.formError.appendChild(ul);
    dom.formError.hidden = false;
  }

  /** 解析后端 400 响应并展示 */
  function renderApiError(payload) {
    if (payload && Array.isArray(payload.errors) && payload.errors.length) {
      showFormErrors(payload.errors);
      return;
    }
    var codeMap = {
      MISSING_FILE: '请先选择要翻译的视频文件。',
      INVALID_PARAMS: '提交的参数无效，请检查语言与音色设置。'
    };
    var msg =
      (payload && payload.error) ||
      (payload && codeMap[payload.code]) ||
      (payload && payload.code) ||
      '请求未通过校验，请检查后重试。';
    showFormError(msg);
  }

  /* ============================================================
     表单提交 / 锁定
     ============================================================ */

  function setFormLocked(locked) {
    dom.submitBtn.disabled = locked;
    dom.submitBtn.classList.toggle('loading', locked);
    dom.fileInput.disabled = locked;
    dom.sourceLang.disabled = locked;
    dom.targetLang.disabled = locked;
    dom.voiceId.disabled = locked;
    dom.swapLang.disabled = locked;
    dom.fileClear.disabled = locked;
    dom.dropzone.style.pointerEvents = locked ? 'none' : '';
    dom.dropzone.style.opacity = locked ? '0.6' : '';
  }

  function initForm() {
    dom.swapLang.addEventListener('click', function () {
      var s = dom.sourceLang.value;
      dom.sourceLang.value = dom.targetLang.value;
      dom.targetLang.value = s;
    });

    dom.form.addEventListener('submit', function (e) {
      e.preventDefault();
      submitJob();
    });
  }

  function submitJob() {
    clearFormError();

    // 客户端预校验
    if (!selectedFile) {
      showFormError('请先选择要翻译的视频文件。');
      return;
    }
    if (dom.sourceLang.value === dom.targetLang.value) {
      showFormError('源语言与目标语言不能相同，请重新选择。');
      return;
    }

    var formData = new FormData();
    formData.append('file', selectedFile);
    formData.append('source_lang', dom.sourceLang.value);
    formData.append('target_lang', dom.targetLang.value);
    formData.append('voice_id', dom.voiceId.value);

    setFormLocked(true);

    fetch('/api/translate-video', {
      method: 'POST',
      body: formData
    })
      .then(function (res) {
        return res
          .json()
          .catch(function () {
            return {};
          })
          .then(function (data) {
            return { ok: res.ok, status: res.status, data: data };
          });
      })
      .then(function (resp) {
        if (resp.status === 202 && resp.data && resp.data.job_id) {
          // 任务已入队
          startJob(resp.data.job_id);
        } else if (resp.status === 400) {
          setFormLocked(false);
          renderApiError(resp.data);
        } else {
          setFormLocked(false);
          showFormError(
            '提交失败（HTTP ' +
              resp.status +
              '）：' +
              ((resp.data && (resp.data.error || resp.data.message)) ||
                '服务器返回异常。')
          );
        }
      })
      .catch(function () {
        setFormLocked(false);
        showFormError('网络错误，无法连接服务器，请检查网络后重试。');
      });
  }

  /* ============================================================
     任务轮询
     ============================================================ */

  function startJob(jobId) {
    activeJobId = jobId;
    pollFailures = 0;
    resetProgressView();
    showView('progress');
    pollOnce();
    pollTimer = window.setInterval(pollOnce, POLL_INTERVAL);
  }

  function stopPolling() {
    if (pollTimer) {
      window.clearInterval(pollTimer);
      pollTimer = null;
    }
  }

  function pollOnce() {
    if (!activeJobId) return;
    var jobId = activeJobId;

    fetch('/api/jobs/' + encodeURIComponent(jobId), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        // 轮询期间用户已切换到其它任务 → 丢弃过期响应
        if (jobId !== activeJobId) return;
        pollFailures = 0;
        dom.netWarning.hidden = true;
        if (!payload || payload.status !== 'ok' || !payload.job) {
          throw new Error('响应格式异常');
        }
        applyJobUpdate(payload.job);
      })
      .catch(function () {
        if (jobId !== activeJobId) return;
        pollFailures += 1;
        if (pollFailures >= MAX_POLL_FAILURES) {
          stopPolling();
          dom.netWarning.hidden = true;
          showJobError(
            '与服务器的连接已中断，无法获取任务进度。该任务可能仍在后台处理，可稍后在「最近任务」中查看。'
          );
        } else {
          dom.netWarning.hidden = false;
          setText(
            dom.netWarning,
            '⚠ 网络不稳定，正在重试…（' +
              pollFailures +
              '/' +
              MAX_POLL_FAILURES +
              '）'
          );
        }
      });
  }

  /** 根据 job 对象刷新当前视图 */
  function applyJobUpdate(job) {
    var state = job.state || 'queued';

    if (state === 'done') {
      stopPolling();
      renderResult(job);
      loadJobs();
      return;
    }
    if (state === 'error') {
      stopPolling();
      showJobError(job.error || '任务处理失败，原因未知。');
      loadJobs();
      return;
    }

    // queued / processing
    renderProgress(job);
  }

  /* ============================================================
     进度视图渲染
     ============================================================ */

  function buildStepsList() {
    dom.stepsList.innerHTML = '';
    STEP_NAMES.forEach(function (name, idx) {
      var li = document.createElement('li');
      li.className = 'step-item';
      li.dataset.step = String(idx + 1);

      var dot = document.createElement('span');
      dot.className = 'step-dot';
      dot.textContent = String(idx + 1);

      var label = document.createElement('span');
      label.textContent = name;

      li.appendChild(dot);
      li.appendChild(label);
      dom.stepsList.appendChild(li);
    });
  }

  function resetProgressView() {
    setText(dom.progressFile, '');
    setText(dom.stateBadge, STATE_LABELS.queued);
    dom.stateBadge.className = 'state-badge is-queued';
    setText(dom.stepText, '步骤 0/' + TOTAL_STEPS);
    dom.progressFill.style.width = '0%';
    setText(dom.progressPercent, '0%');
    setText(dom.progressLabel, '任务已提交，准备处理…');
    dom.netWarning.hidden = true;
    buildStepsList();
  }

  function renderProgress(job) {
    var state = job.state || 'queued';
    var percent = clampPercent(job.percent);
    var total = Number(job.total_steps) > 0 ? Number(job.total_steps) : TOTAL_STEPS;
    var step = Number(job.step) || 0;

    // 输入信息
    if (job.input) {
      setText(
        dom.progressFile,
        (job.input.file_name || '视频文件') +
          ' · ' +
          langName(job.input.source_lang) +
          ' → ' +
          langName(job.input.target_lang)
      );
    }

    // 状态徽标
    setText(dom.stateBadge, STATE_LABELS[state] || state);
    dom.stateBadge.className = 'state-badge is-' + state;

    // 步骤计数
    setText(dom.stepText, '步骤 ' + step + '/' + total);

    // 进度条
    dom.progressFill.style.width = percent + '%';
    setText(dom.progressPercent, percent + '%');
    setText(dom.progressLabel, job.label || STATE_LABELS[state] || '处理中…');

    // 步骤清单高亮
    var items = dom.stepsList.children;
    for (var i = 0; i < items.length; i++) {
      var n = i + 1;
      items[i].classList.remove('is-active', 'is-done');
      if (n < step) {
        items[i].classList.add('is-done');
      } else if (n === step) {
        items[i].classList.add('is-active');
      }
    }
  }

  /* ============================================================
     结果视图渲染
     ============================================================ */

  function renderResult(job) {
    var input = job.input || {};
    var result = job.result || {};
    var downloads = job.downloads || {};
    var jobId = job.id || activeJobId;

    setText(
      dom.resultFile,
      (input.file_name || '视频文件') +
        (input.file_size_mb != null
          ? ' · ' + formatMb(input.file_size_mb)
          : '') +
        ' · ' +
        langName(input.source_lang) +
        ' → ' +
        langName(input.target_lang)
    );

    // 视频
    var videoUrl =
      downloads.video || '/api/jobs/' + encodeURIComponent(jobId) + '/download/video';
    dom.resultVideo.src = videoUrl;
    dom.resultVideo.load();

    // 原文 / 译文
    setText(dom.textSrc, result.text_src || '');
    setText(dom.textTgt, result.text_tgt || '');

    // 下载链接
    dom.dlVideo.href = videoUrl;
    dom.dlAudio.href =
      downloads.audio || '/api/jobs/' + encodeURIComponent(jobId) + '/download/audio';
    dom.dlSubtitle.href =
      downloads.subtitle ||
      '/api/jobs/' + encodeURIComponent(jobId) + '/download/subtitle';

    showView('result');
  }

  /* ============================================================
     错误视图渲染
     ============================================================ */

  function showJobError(message) {
    setText(dom.errorMessage, message);
    showView('error');
  }

  /* ============================================================
     重置回表单
     ============================================================ */

  function resetToForm() {
    stopPolling();
    activeJobId = null;
    pollFailures = 0;

    // 释放视频资源
    if (dom.resultVideo) {
      dom.resultVideo.pause();
      dom.resultVideo.removeAttribute('src');
      dom.resultVideo.load();
    }

    setFile(null);
    clearFormError();
    setFormLocked(false);
    dom.netWarning.hidden = true;

    showView('form');
    loadJobs();
    highlightActiveJob();
  }

  /* ============================================================
     最近任务列表
     ============================================================ */

  function loadJobs() {
    dom.refreshJobs.classList.add('spinning');

    fetch('/api/jobs', { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        var jobs = (payload && payload.jobs) || [];
        renderJobsList(jobs);
      })
      .catch(function () {
        // 仅在列表本来就空时显示错误，避免覆盖已有内容
        if (!dom.jobsList.querySelector('.job-item')) {
          dom.jobsList.innerHTML =
            '<p class="jobs-empty">暂时无法加载任务列表。</p>';
        }
      })
      .then(function () {
        dom.refreshJobs.classList.remove('spinning');
      });
  }

  function renderJobsList(jobs) {
    dom.jobsList.innerHTML = '';

    if (!jobs.length) {
      dom.jobsList.innerHTML =
        '<p class="jobs-empty">还没有任务，上传视频即可开始。</p>';
      return;
    }

    // 按更新时间倒序
    jobs
      .slice()
      .sort(function (a, b) {
        return (
          new Date(b.updated_at || b.created_at || 0) -
          new Date(a.updated_at || a.created_at || 0)
        );
      })
      .forEach(function (job) {
        dom.jobsList.appendChild(buildJobItem(job));
      });

    highlightActiveJob();
  }

  function buildJobItem(job) {
    var id = job.job_id || job.id;
    var state = job.state || 'queued';
    var percent = clampPercent(job.percent);
    var input = job.input || {};

    var btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'job-item';
    btn.dataset.jobId = id;

    // 顶部：文件名 + 状态
    var top = document.createElement('div');
    top.className = 'job-top';

    var name = document.createElement('span');
    name.className = 'job-name';
    name.textContent = input.file_name || '视频任务 ' + id;

    var pill = document.createElement('span');
    pill.className = 'job-pill is-' + state;
    pill.textContent = STATE_LABELS[state] || state;

    top.appendChild(name);
    top.appendChild(pill);

    // 中部：语言 + 时间
    var meta = document.createElement('div');
    meta.className = 'job-meta';

    var langs = document.createElement('span');
    langs.className = 'job-langs';
    langs.textContent =
      langName(input.source_lang) + ' → ' + langName(input.target_lang);

    var time = document.createElement('span');
    time.textContent = formatTime(job.updated_at || job.created_at);

    meta.appendChild(langs);
    meta.appendChild(time);

    // 进度迷你条
    var bar = document.createElement('div');
    bar.className = 'job-mini-bar';
    var fill = document.createElement('div');
    fill.className = 'job-mini-fill';
    if (state === 'done') {
      fill.classList.add('is-done');
      fill.style.width = '100%';
    } else if (state === 'error') {
      fill.classList.add('is-error');
      fill.style.width = '100%';
    } else {
      fill.style.width = percent + '%';
    }
    bar.appendChild(fill);

    btn.appendChild(top);
    btn.appendChild(meta);
    btn.appendChild(bar);

    btn.addEventListener('click', function () {
      openJob(id);
    });

    return btn;
  }

  /** 高亮当前正在查看的任务 */
  function highlightActiveJob() {
    var items = dom.jobsList.querySelectorAll('.job-item');
    for (var i = 0; i < items.length; i++) {
      items[i].classList.toggle(
        'is-active',
        activeJobId != null && items[i].dataset.jobId === String(activeJobId)
      );
    }
  }

  /** 点击最近任务 → 打开其状态/结果视图 */
  function openJob(jobId) {
    stopPolling();
    activeJobId = jobId;
    pollFailures = 0;
    highlightActiveJob();

    resetProgressView();
    showView('progress');
    setText(dom.progressLabel, '正在加载任务信息…');

    fetch('/api/jobs/' + encodeURIComponent(jobId), { cache: 'no-store' })
      .then(function (res) {
        if (!res.ok) throw new Error('HTTP ' + res.status);
        return res.json();
      })
      .then(function (payload) {
        if (jobId !== activeJobId) return;
        if (!payload || payload.status !== 'ok' || !payload.job) {
          throw new Error('响应格式异常');
        }
        var job = payload.job;
        var state = job.state || 'queued';

        if (state === 'done') {
          renderResult(job);
        } else if (state === 'error') {
          showJobError(job.error || '任务处理失败，原因未知。');
        } else {
          // 仍在进行中 → 渲染并继续轮询
          renderProgress(job);
          pollFailures = 0;
          pollTimer = window.setInterval(pollOnce, POLL_INTERVAL);
        }
      })
      .catch(function () {
        if (jobId !== activeJobId) return;
        showJobError('无法加载该任务的信息，请稍后重试。');
      });
  }

  /* ============================================================
     绑定结果 / 错误 / 刷新按钮
     ============================================================ */

  function initActions() {
    dom.resultAgain.addEventListener('click', resetToForm);
    dom.errorRetry.addEventListener('click', resetToForm);
    dom.refreshJobs.addEventListener('click', loadJobs);
  }

  /* ============================================================
     启动
     ============================================================ */

  function init() {
    initSelects();
    initDropzone();
    initForm();
    initActions();
    buildStepsList();
    showView('form');
    loadJobs();
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
