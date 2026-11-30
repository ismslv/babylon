var config = {};

var activeLang = null;
var activeUser = null;
var activeFormat = null;

var toolTitle = document.getElementById('tool_title');
var toolTitleText = document.getElementById('tool_title_text');
var toolSave  = document.getElementById('tool_save');
var toolSaveText = document.getElementById('button_save');
var toolDelete  = document.getElementById('tool_delete');
var toolDeleteText = document.getElementById('button_delete');

var formUser = document.getElementById('form_user');
var formLang = document.getElementById('form_language');
var formFormat = document.getElementById('form_format');
var fileResource = document.getElementById('fileResource');
var list_resources = document.getElementById('resourcesAdmin');
var list_dialog_resources = document.getElementById('dialogResourcesAdmin');

var fileInput = document.getElementById('file_import');

var allLangs = [];
var allUsers = [];

document.addEventListener('DOMContentLoaded', async () => {
  deselectAll();
  await getConfig();
  loadLanguages();
  loadUsers();
  loadFormats();

  toolSave.onclick = onSaveTool;
  toolDelete.onclick = onDeleteTool;

  document.getElementById('sidebar_button_new_lang').onclick = () => {
    activeLang = null;
    deselectAll();
    showEditLang();
  };

  document.getElementById('sidebar_button_resources').onclick = () => {
    deselectAll();
    showEditResources();
  };

  document.getElementById('sidebar_button_new_user').onclick = () => {
    activeUser = null;
    deselectAll();
    showEditUser();
  };

  fillResourceParents(
      document.getElementById('resourceParent')
  );

  await loadResources();
  await loadFileResources();
  await loadDialogResources();
});

function loadLanguages() {
  fetch('api.php?action=languages')
    .then(r => r.json())
    .then(langs => {
      allLangs = langs;

      const ul = document.getElementById('langListSidebar');
      ul.innerHTML = langs.map(l => {
          const pct = Math.round(l.progress);
          const done = l.done, total = l.total;
          return `
          <li class="lang-li" data-id="${l.id}">
          <div>${l.name == 'EN' ? 'English' : l.name}</div>
          <div class="lang-progress">${done}/${total}</div>
          <div class="bar">
              <div class="fill" style="width:${pct}%;"></div>
          </div>
          </li>`;
      }).join('');
      ul.querySelectorAll('li').forEach(li => {
          li.onclick = () => {
              activeLang = li.dataset.id;
              deselectAll();
              document.querySelector('.lang-li[data-id="'+activeLang+'"]').classList.add('active');
              showEditLang();
          };
      });

      const c = document.getElementById('ulangs');
      c.innerHTML = langs.map(l => {
        return `<label><input class="ulang-check" type="checkbox" value="${l.code}"/> ${l.name} (${l.code})</label><br/>`;
      }).join('');
    });
}

function showEditResources() {
  list_resources.style.display = 'block';
  list_dialog_resources.style.display = 'block';
}

function showEditLang() {
  activeUser = null;
  activeFormat = null;
  formLang.style.display = 'block';
  var code = "";
  var name = "";
  var lang = allLangs.find(l => l.id == activeLang);
  if (lang) {
    code = lang.code;
    name = lang.name;
  }
  document.getElementById('lcode').value = code;
  document.getElementById('lname').value = name;

  toolTitle.style.display = 'inline-block';
  toolSave.style.display = 'inline-block';
  toolDelete.style.display = 'inline-block';

  toolTitleText.textContent = lang ? 'editing language' : 'adding language';
  toolSaveText.textContent = lang ? 'save' : 'add';
  toolDeleteText.textContent = lang ? 'delete' : 'cancel';
}

function showEditUser() {
  activeLang = null;
  activeFormat = null;
  formUser.style.display = 'block';

  var name = "";
  var role = "translator";
  var user = allUsers.find(u => u.id == activeUser);
  if (user) {
    name = user.username;
    role = user.role;
  }
  document.getElementById('uname').value = name;
  document.getElementById('urole').value = role;

  document.querySelectorAll('.ulang-check').forEach(inp => {
    inp.checked = user ? user.langs.includes(inp.value) : false;
  });

  toolTitle.style.display = 'inline-block';
  toolSave.style.display = 'inline-block';
  toolDelete.style.display = 'inline-block';

  toolTitleText.textContent = user ? 'editing user' : 'adding user';
  toolSaveText.textContent = user ? 'save' : 'add';
  toolDeleteText.textContent = user ? 'delete' : 'cancel';
}

function showEditFormat() {
  activeLang = null;
  activeUser = null;
  formFormat.style.display = 'block';
  fileResource.style.display = 'block';

  getFormatMenu();
}

function onSaveTool() {
  if (activeLang != null) {
    // save active lang
    fetch('api.php?action=lang_rename', {
      method: 'POST',
      body: new URLSearchParams({
        id: activeLang,
        code: document.getElementById('lcode').value,
        name: document.getElementById('lname').value
      })
    })
    .then(r => r.json()).then(() => {
        activeLang = null;
        loadLanguages();
        deselectAll();
      });
  } else if (activeUser != null) {
    // save active user
    const checks = document.querySelectorAll('.ulang-check:checked');
    const langs = Array.from(checks).map(cb => cb.value);
    const params = new URLSearchParams();
    params.append('id', activeUser);
    params.append('name', document.getElementById('uname').value);
    params.append('role', document.getElementById('urole').value);
    langs.forEach(l => params.append('langs[]', l));

    fetch('api.php?action=user_rename', {
      method: 'POST',
      body: params
    })
      .then(r => r.json()).then(() => {
        activeUser = null;
        loadUsers();
        deselectAll();
      });
  } else if (formLang.style.display == 'block') {
    // add new lang
    fetch('api.php?action=add_language', {
      method: 'POST',
      body: new URLSearchParams({
        code: document.getElementById('lcode').value,
        name: document.getElementById('lname').value
      })
    })
      .then(r => r.json()).then(() => {
        activeLang = null;
        loadLanguages();
        deselectAll();
      });
  } else if (formUser.style.display == 'block') {
    // add new user
    const checks = document.querySelectorAll('.ulang-check:checked');
    const langs = Array.from(checks).map(cb => cb.value);
    const params = new URLSearchParams();
    params.append('name', document.getElementById('uname').value);
    params.append('role', document.getElementById('urole').value);
    langs.forEach(l => params.append('langs[]', l));

    fetch('api.php?action=add_user', {
      method: 'POST',
      body: params
    })
      .then(r => r.json()).then(() => {
        activeUser = null;
        loadUsers();
        deselectAll();
      });
  }
}

function onDeleteTool() {
  if (activeLang != null) {
    fetch('api.php?action=lang_delete', {
      method: 'POST',
      body: new URLSearchParams({ id: activeLang })
    }).then(r => r.json()).then(() => {
      activeLang = null;
      loadLanguages();
      deselectAll();
    });
  } else if (activeUser != null) {
    fetch('api.php?action=user_delete', {
      method: 'POST',
      body: new URLSearchParams({ id: activeUser })
    }).then(r => r.json()).then(() => {
      activeUser = null;
      loadUsers();
      deselectAll();
    });
  }
}

function loadUsers() {
  fetch('api.php?action=users')
    .then(r => r.json())
    .then(users => {
      allUsers = users;
      const ul = document.getElementById('userListSidebar');
      ul.innerHTML =
        users.map(u => `<li class="user-li" data-id="${u.id}">${u.username} ${u.online ? '●' : '○'}
        <br/>${u.role == 'admin' ? '<span class="admin">⁜</span>' : ''}<small>[${u.langs.join(', ')}]</small></li>`).join('');
      ul.querySelectorAll('li').forEach(li => {
          li.onclick = () => {
              activeUser = li.dataset.id;
              deselectAll();
              document.querySelector('.user-li[data-id="'+activeUser+'"]').classList.add('active');
              showEditUser();
          };
      });
    });
}

function loadFormats() {
  fetch('api.php?action=formats')
    .then(r => r.json())
    .then(formats => {
      const ul = document.getElementById('formatListSidebar');
      ul.innerHTML = formats.map(f => {
          return `<li class="format-li" data-id="${f.id}">${f.name}<br/><small>[${f.extension}]</small></li>`;
      }).join('');
      ul.querySelectorAll('li').forEach(li => {
          li.onclick = () => {
              activeFormat = li.dataset.id;
              deselectAll();
              document.querySelector('.format-li[data-id="'+activeFormat+'"]').classList.add('active');
              showEditFormat();
          };
      });
    });
}

function button(txt, fn) {
  const b = document.createElement('button');
  b.textContent = txt;
  b.onclick = fn;
  return b;
}

async function getConfig() {
    config = await jget('api.php?action=config')
    setUIfromConfig();
}

function setUIfromConfig() {
    document.querySelector('.logo_t2').textContent = config.project_name;
    document.title = "Babylon • " + config.project_name;

    if (config.custom_names) {
        if (config.custom_names.languages)
            document.getElementById('tr_langs').textContent = config.custom_names.languages;
        if (config.custom_names.resources)
            document.getElementById('tr_resources').textContent = config.custom_names.resources;
        if (config.custom_names.translators)
            document.getElementById('tr_translators').textContent = config.custom_names.translators;
        if (config.custom_names.greeting)
            document.getElementById('tr_greeting').textContent = config.custom_names.greeting.replace('username', current_user);
        if (config.custom_names.public)
            document.getElementById('tr_public').textContent = config.custom_names.public;
        if (config.custom_names.exit)
            document.getElementById('tr_exit').textContent = config.custom_names.exit;
    }
}

function getFormatMenu() {
    fetch('api.php?action=format_menu', {
      method: 'POST',
      body: new URLSearchParams({format: activeFormat})
    })
        .then(r => r.json()).then(menu_cfg => {
          renderFormatMenu(menu_cfg);
        });
}

function renderFormatMenu(menuCfg) {
  formFormat.innerHTML = '';
  var html = "";
  menuCfg.forEach(item => {
    switch (item[0]) {
      case "text":
        if (item.length >= 2) {
          var text = item[1];
          // match all [] by regexp
          text = text.replace(/\[(.*?)\]/g, function (match, p1) {
            p1 = p1.split('.');
            if (config[p1[0]] == undefined) return match;
            var c = config[p1[0]];
            for (var i = 1; i < p1.length; i++) {
              if (c[p1[i]] == undefined) return match;
              c = c[p1[i]];
            }
            return c || match;
          });
          html += '<p>' + text + '</p>';
        }
        break;
      
      case "zip":
        if (item.length >= 2) {
          html += '<p><button onclick="downloadZip(\'' + activeFormat + '\')">' + item[1] + '</button></p>';
        }
        break;
      
      case "import":
        if (item.length >= 2) {
          html += '<p><button onclick="upload(\'' + activeFormat + '\', null)">' + item[1] + '</button></p>';
        }
        break;
      
      case "export":
        if (item.length >= 2) {
          html += '<p><button onclick="download(\'' + activeFormat + '\')">' + item[1] + '</button></p>';
        }
        break;
      
      case "by_lang_import":
        if (item.length >= 2) {
          html += allLangs.map(l => {
            var b = ' <button onclick="upload(\'' + activeFormat + '\', \'' + l.code + '\')">' + item[1] + '</button>';
            return '<p>' + l.code + b + '</p>';
          }).join('');
        }
        break;
      
      case "by_lang_export":
        if (item.length >= 2) {
          html += allLangs.map(l => {
            var b = ' <button onclick="downloadByLang(\'' + activeFormat + '\', \'' + l.code + '\')">' + item[1] + '</button>';
            return '<p>' + l.code + b + '</p>';
          }).join('');
        }
        break;
      
      case "by_lang_import_export":
        if (item.length >= 3) {
          html += allLangs.map(l => {
            var b1 = ' <button onclick="upload(\'' + activeFormat + '\', \'' + l.code + '\')">' + item[1] + '</button>';
            var b2 = ' <button onclick="downloadByLang(\'' + activeFormat + '\', \'' + l.code + '\')">' + item[2] + '</button>';
            return '<p>' + l.code + b1 + b2 + '</p>';
          }).join('');
        }
        break;
      
      case 'quick_dialog_update':
        html += `
        <button id="quickDialogUpdate" title="Click to update. Shift-click to force update. Right-click to change directory.">quick dialog update</button>
        <span id="quickDialogStatus"></span>
        <details id="quickDialogReport" hidden>
            <summary>Update report</summary>
            <div id="quickDialogReportContent"></div>
        </details>
        `;

      default:
        break;
    }
  })
  formFormat.innerHTML = html;
}

function downloadZip(fmt) {
  window.location = `api.php?action=export_zip&format=${fmt}&resource=${getFileResource()}`;
}

function downloadByLang(fmt, lang) {
  window.location = `api.php?action=export&format=${fmt}&lang=${lang}&resource=${getFileResource()}`;
}

function download(fmt) {
  window.location = `api.php?action=export&format=${fmt}&resource=${getFileResource()}`;
}

function upload(fmt, lang) {
  fileInput.onchange = () => {
    const fd = new FormData();
    fd.append('format', fmt);
    if (lang != null)
      fd.append('lang', lang);
    fd.append('file', fileInput.files[0]);
    
    if (format !== 'dialogre') {

        const rid = getFileResource();

        if (!rid) {
            alert('Select a resource first');
            return;
        }

        fd.append('resource', rid);
    }

    fetch('api.php?action=import', {
      method: 'POST',
      body: fd
    })
      .then(r => r.json())
      .then(res => {
        if (activeFormat == "Dialogre") {
            loadDialogResources();
        }
        activeFormat = null;
        loadLanguages();
        deselectAll();
      });
  };
  fileInput.click();
}

function deselectAll() {
  document.querySelectorAll('li.active').forEach(l => l.classList.remove('active'));
  formUser.style.display = 'none';
  fileResource.style.display = 'none';
  formFormat.style.display = 'none';
  formLang.style.display = 'none';
  toolTitle.style.display = 'none';
  toolSave.style.display = 'none';
  toolDelete.style.display = 'none';
  list_resources.style.display = 'none';
  list_dialog_resources.style.display = 'none';
}

function resourceParents(tree, prefix = '') {
    const result = [];

    for (const [name, children] of Object.entries(tree || {})) {
        const path = prefix ? `${prefix}/${name}` : name;

        if (!children || Object.keys(children).length === 0) {
            result.push(path);
        } else {
            result.push(...resourceParents(children, path));
        }
    }

    return result;
}

function fillResourceParents(select, selected = '') {
    const parents = resourceParents(config.resource_tree);

    select.replaceChildren();

    select.add(new Option('(root)', ''));

    for (const parent of parents) {
        select.add(new Option(parent, parent));
    }

    // Preserve parents removed from config.
    if (selected && !parents.includes(selected)) {
        select.add(new Option(
            `${selected} (missing folder)`,
            selected
        ));
    }

    select.value = selected;
}

async function loadResources() {
    const resources = await jget(
        'api.php?action=resources&lang=' +
        encodeURIComponent(config.base_language)
    );

    const manualResources = resources.filter(
        r => r.type === 'manual'
    );

    const box = document.getElementById('resourcesList');
    box.replaceChildren();

    for (const r of manualResources) {
        const row = document.createElement('div');
        row.className = 'resource-row';

        row.innerHTML = `
            <span class="resource-code"></span>
            <input class="resource-name" type="text">
            <select class="resource-parent"></select>
            <span class="resource-total"></span>
            <button class="resource-save">save</button>
            <button class="resource-delete">delete</button>
        `;

        const name = row.querySelector('.resource-name');
        const parent = row.querySelector('.resource-parent');
        const save = row.querySelector('.resource-save');
        const del = row.querySelector('.resource-delete');

        row.querySelector('.resource-code').textContent = r.code;
        row.querySelector('.resource-total').textContent =
            `${r.total} strings`;

        name.value = r.name;

        fillResourceParents(parent, r.parent);

        save.addEventListener('click', async () => {
            await editResource(r.id, name.value, parent.value);
        });

        del.addEventListener('click', async () => {
            await deleteResource(r);
        });

        // Protect the single resource.
        del.disabled = resources.length == 1;

        box.appendChild(row);
    }
}

async function resourcePost(action, data) {
    const response = await fetch(
        'api.php?action=' + action,
        {
            method: 'POST',
            body: new URLSearchParams(data)
        }
    );

    const res = await response.json();

    if (!response.ok || !res.success) {
        throw new Error(res.error || 'Resource operation failed');
    }

    return res;
}

document.getElementById('addResourceForm')
    .addEventListener('submit', async e => {
        e.preventDefault();

        const form = e.currentTarget;
        const data = new FormData(form);

        try {
            await resourcePost('add_resource', data);

            form.reset();
            await loadResources();
            await loadFileResources();

        } catch (err) {
            alert(err.message);
        }
    });

async function editResource(id, name, parent) {
    try {
        await resourcePost('resource_edit', {
            id,
            name,
            parent
        });

        await loadResources();
        await loadFileResources();

    } catch (err) {
        alert(err.message);
    }
}

async function deleteResource(resource) {
    if (!confirm(
        `Delete "${resource.name}"?\n\n` +
        `All ${resource.total} strings and their translations ` +
        `will be permanently deleted.`
    )) {
        return;
    }

    try {
        await resourcePost('resource_delete', {
            id: resource.id
        });

        await loadResources();
        await loadFileResources();

    } catch (err) {
        alert(err.message);
    }
}
async function jget(url) { return (await fetch(url)).json() }
async function jpost(url, obj) {
    return (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) })).json()
}

async function loadFileResources() {
    const rows = await jget(
        'api.php?action=resources&lang=' +
        encodeURIComponent(config.base_language)
    );

    if (!Array.isArray(rows)) {
        throw new Error(rows.error || 'Cannot load resources');
    }

    const select = document.getElementById('fileResource');
    const previous = select.value;

    select.replaceChildren();

    select.add(new Option('Entire project', '0'));

    for (const r of rows.filter(r => r.type === 'manual')) {
        const label = r.parent
            ? `${r.parent} / ${r.name}`
            : r.name;

        select.add(new Option(label, r.id));
    }

    if ([...select.options].some(o => o.value === previous)) {
        select.value = previous;
    }
}

function getFileResource() {
    return Number(
        document.getElementById('fileResource').value
    );
}

let dialogResources = [];

async function loadDialogResources() {

    const resources = await jget(
        'api.php?action=resources&lang=' +
        encodeURIComponent(config.base_language)
    );

    dialogResources = resources
        .filter(r => r.type === 'dialogre')
        .sort((a, b) =>
            a.parent.localeCompare(b.parent) ||
            a.name.localeCompare(b.name)
        );

    document.getElementById(
        'dialogResourceCount'
    ).textContent = dialogResources.length;

    if (document.getElementById(
        'dialogResourcesAdmin'
    ).open) {
        renderDialogResources();
    }
}

function renderDialogResources() {

    const box = document.getElementById(
        'dialogResourcesList'
    );

    const query = document.getElementById(
        'dialogResourceSearch'
    ).value.trim().toLowerCase();

    box.replaceChildren();

    let lastParent = null;

    for (const resource of dialogResources) {

        const searchable = [
            resource.name,
            resource.code,
            resource.parent
        ].join(' ').toLowerCase();

        if (!searchable.includes(query)) {
            continue;
        }

        if (resource.parent !== lastParent) {

            const folder = document.createElement('div');

            folder.className = 'dialog-resource-folder';
            folder.textContent = resource.parent || '/';

            box.appendChild(folder);

            lastParent = resource.parent;
        }

        const row = document.createElement('div');
        row.className = 'dialog-resource-row';

        row.classList.toggle(
            'dialog-resource-missing',
            typeof missingDialogCodes !== 'undefined' &&
            missingDialogCodes.has(resource.code)
        );

        const info = document.createElement('div');

        const name = document.createElement('div');
        name.className = 'dialog-resource-name';
        name.textContent = resource.name;

        const code = document.createElement('small');
        code.textContent =
            `${resource.code} · ${resource.total} strings`;

        info.append(name, code);

        const del = document.createElement('button');
        del.textContent = 'delete';

        del.addEventListener('click', () =>
            deleteDialogResource(resource)
        );

        row.append(info, del);
        box.appendChild(row);
    }
}

document.getElementById('dialogResourceSearch')
    .addEventListener('input', renderDialogResources);

document.getElementById('dialogResourcesAdmin')
    .addEventListener('toggle', event => {

        if (event.target.open) {
            renderDialogResources();
        } else {
            document.getElementById(
                'dialogResourcesList'
            ).replaceChildren();
        }
    });

async function deleteDialogResource(resource) {

    if (!confirm(
        `Delete "${resource.name}"?\n\n` +
        `All ${resource.total} strings and their ` +
        `translations will be permanently deleted.`
    )) {
        return;
    }

    try {

        await resourcePost('resource_delete', {
            id: resource.id
        });

        await loadDialogResources();
        await loadResources();
        await loadFileResources();

    } catch (error) {
        alert(error.message);
    }
}

function renderDialogUpdateReport(stats) {
    missingDialogCodes = new Set(
        stats.missing.map(r => r.code)
    );

    const report = document.getElementById(
        'quickDialogReport'
    );

    const content = document.getElementById(
        'quickDialogReportContent'
    );

    content.replaceChildren();

    const lines = [
        ['New dialogues', stats.created],
        ['Updated dialogues', stats.updated],
        ['Unchanged dialogues', stats.unchanged],
        ['Strings added', stats.added],
        ['Strings modified', stats.modified],
        ['Strings removed', stats.removed],
        ['Errors', stats.errors.length],
        ['Missing files', stats.missing.length]
    ];

    for (const [label, value] of lines) {

        const row = document.createElement('div');
        row.className = 'dialog-report-row';

        const title = document.createElement('span');
        title.textContent = label;

        const number = document.createElement('span');
        number.textContent = value;

        row.append(title, number);
        content.appendChild(row);
    }

    for (const error of stats.errors) {

        const row = document.createElement('div');

        row.className = 'dialog-report-error';
        row.textContent =
            `${error.file}: ${error.error}`;

        content.appendChild(row);
    }

    for (const resource of stats.missing) {

        const row = document.createElement('div');
        row.className = 'dialog-report-missing';

        row.textContent =
            `Missing: ${resource.parent}/${resource.code}`;

        content.appendChild(row);
    }

    report.hidden = false;

    report.open =
        stats.errors.length > 0 ||
        stats.missing.length > 0;
}