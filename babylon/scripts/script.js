var user = null;
var users = [];

var config = {};

let activeResource = 0;
let resources = [];

const resourceStorageKey =
    'babylon.resource.' + location.pathname;

const folderStorageKey =
    'babylon.folders.' + location.pathname;

let openResourceFolders = new Set();

try {
    openResourceFolders = new Set(
        JSON.parse(localStorage.getItem(folderStorageKey) || '[]')
    );
} catch {}

document.getElementById('pwd').onclick = async () => {
    const old = prompt('Current password:'); if (old === null) return;
    const neo = prompt('New password:'); if (neo === null) return;
    const res = await jpost('api.php?action=change_password', { old, new: neo });
    alert(res.success
        ? 'Password changed'
        : (res.error || 'Unknown error'));
};
async function jget(url) { return (await fetch(url)).json() }
async function jpost(url, obj) {
    return (await fetch(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(obj) })).json()
}
function autoResize(textarea) {
    textarea.style.height = '0px';
    textarea.style.height = textarea.scrollHeight + 'px';
}

async function loadUsers() {
    users = await jget('api.php?action=users');
    document.getElementById('userListSidebar').innerHTML =
        users.map(u => `<li class="user-li">${u.username} ${u.online ? '●' : '○'}
        <br/>${u.role == 'admin' ? '<span class="admin">⁜</span>' : ''}<small>[${u.langs.join(', ')}]</small></li>`).join('');
    user = users.find(u => u.username == current_user);
}
let activeLang = null;

async function loadLangs() {
    const rid = activeResource;

    const langs = await jget(
        'api.php?action=languages&resource=0'// + rid
    );

    if (rid !== activeResource) return;
    const ul = document.getElementById('langListSidebar');
    ul.innerHTML = langs.map(l => {
        const pct = Math.round(l.progress);
        const done = l.done, total = l.total;
        return `
        <li class="lang-li" data-code="${l.code}">
        <div>${l.name == 'EN' ? 'English' : l.name}</div>
        <div class="lang-progress">${done}/${total}</div>
        <div class="bar">
            <div class="fill" style="width:${pct}%;"></div>
        </div>
        </li>`;
    }).join('');
    ul.querySelectorAll('li').forEach(li => {
        li.onclick = async () => {   // highlight active
            activeLang = li.dataset.code;
            await loadResources();
            await loadStrings();
            if (!document.getElementById('glossaryPanel').hidden) {
                await loadGlossary();
            }
        };
    });
    if (!activeLang && langs.length) {
        if (user && user.langs && user.langs.length) activeLang = user.langs[0];
        else activeLang = langs[0].code;
        loadResources();
        loadStrings();
    }
}
async function loadStrings() {
    const lang = activeLang;
    const rid = activeResource;
    const resp = await jget(
        'api.php?action=strings&lang=' +
        encodeURIComponent(lang) +
        '&resource=' + rid
    );
    // Ignore outdated responses if the user switched
    // language or resource while loading.
    if (lang !== activeLang || rid !== activeResource) {
        return;
    }

    const editOK = resp.editable;
    const isBase = activeLang === config.base_language;
    const commentOK = isBase && resp.can_comment;
    const box = document.getElementById('stringsList');
    const minVer = parseFloat(document.getElementById('verFilter').value || '1.0');
    const resourceCode = resources.find(
            r => Number(r.id) === Number(activeResource)
        )?.code || '';
    
    allVersions.clear();
    const rows = !config.use_versions ? resp.rows : resp.rows.filter(r => {
        allVersions.add(r.version);
        return parseFloat(r.version) >= minVer;
    });
    box.innerHTML = rows.map(s => {
    const pr = getStringPresentation(s);
    const hint = getStringHint(pr.key, resourceCode);
    let _key = config.split_keys ? "<div>" + escapeHTML(pr.key).replaceAll(config.split_keys, "</div><div>") + "</div>" : escapeHTML(pr.key);
    return `
    <div class="string ${pr.classes.join(' ')}">
        <div class="string_left">
        ${config.use_versions ? `<span class="ver-badge">[${s.version}]</span><br/>` : ''}
        <div class="string-key" meta-key="${s.key}">${_key}</div>
        </div>
        <div class="string_right">
            ${!isBase && s.comment
                ? `<div class="comment-inp-container"><div class="string-comment">${escapeHTML(s.comment)}</div></div>`
                : ''}

            ${s.english
                ? `<div class="string-en">${escapeHTML(s.english)}</div>`
                : ''}
            
            ${commentOK
                ? `<div class="comment-inp-container"><textarea class="comment-inp"
                        data-id="${s.id}"
                    >${escapeHTML(s.comment || '')}</textarea></div>`
                : ''}

            <textarea class="string-inp"
                data-lang="${activeLang}"
                data-id="${s.id}"
                data-key="${pr.key}"
                ${editOK ? '' : 'readonly'}
                placeholder="${escapeHTML(hint)}"
            >${escapeHTML(s.translation || '')}</textarea>
            
            <label class="fuzzyLbl"><input type="checkbox" class="fuzzy-box" data-id="${s.id}"> fz</label>
            ${activeLang == config.base_language && editOK ? '<button onclick="deleteString('+s.id+')">delete</button>' : ''}
        </div>
    </div>
    `
    }).join('');
    box.querySelectorAll('.string-inp').forEach(inp => {
        if (editOK) {
            inp.addEventListener('input', function () {
                autoResize(this);
            });

            inp.addEventListener('change', async () => {
                const sid = +inp.dataset.id;
                const val = inp.value;
                const lang = inp.dataset.lang;
                const savingEl = document.getElementById('saving');

                savingEl.style.display = 'inline';
                inp.classList.add('saving');

                try {
                    const res = await jpost(
                        'api.php?action=save_translation',
                        {
                            string_id: sid,
                            value: val,
                            lang: lang
                        }
                    );

                    if (!res.success) {
                        throw new Error(
                            res.error || 'Cannot save translation'
                        );
                    }

                    // Update translated/untranslated state.
                    inp.classList.toggle('untranslated', val === '');
                    inp.classList.toggle('translated', val !== '');

                    // Update aggregate fuzzy state for base language.
                    if (res.fuzzy !== undefined) {
                        const check = inp.closest('.string')
                            .querySelector('.fuzzy-box');

                        check?.setFuzzyState?.(Number(res.fuzzy));
                    }

                    if (lang === activeLang && inp.isConnected) {
                        let tr = updateUntranslatedCount();

                        updateLanguageCounter(lang, tr);
                        updateResourceCounter(activeResource, tr);
                    }

                    updateGlossaryTerm(inp.dataset.key, val, lang);

                } catch (err) {
                    alert(err.message);

                } finally {
                    inp.classList.remove('saving');
                    savingEl.style.display = 'none';
                }
            });
        }

        autoResize(inp);
    });
    box.querySelectorAll('.comment-inp').forEach(inp => {
        inp.addEventListener('input', () => {
            autoResize(inp);
        });

        inp.addEventListener('change', async () => {

            const savingEl = document.getElementById('saving');

            savingEl.style.display = 'inline';
            inp.classList.add('saving');

            try {
                const res = await jpost(
                    'api.php?action=save_comment',
                    {
                        string_id: +inp.dataset.id,
                        comment: inp.value
                    }
                );

                if (!res.success) {
                    throw new Error(res.error || 'Cannot save comment');
                }

            } catch (err) {
                alert(err.message);

            } finally {
                inp.classList.remove('saving');
                savingEl.style.display = 'none';
            }
        });

        autoResize(inp);
    });
    box.querySelectorAll('.string').forEach(row => {
        const input = row.querySelector('.string-inp');
        const check = row.querySelector('.fuzzy-box');
        const sid = +input.dataset.id;

        if (!check) return;

        const match = resp.rows.find(x => +x.id === sid);
        let state = Number(match?.fuzzy || 0);

        function setFuzzyState(value) {
            state = value;

            check.checked = state === 1;
            check.indeterminate = state === 2;

            input.classList.toggle('fuzzy', state !== 0);
        }

        setFuzzyState(state);
        check.setFuzzyState = setFuzzyState;

        check.disabled = isBase ? !resp.can_comment : !editOK;

        check.addEventListener('change', async () => {
            const fuzzy = check.checked ? 1 : 0;
            const previousState = state;

            check.disabled = true;

            try {
                const res = await jpost('api.php?action=mark_fuzzy', {
                    string_id: sid,
                    lang: input.dataset.lang,
                    fuzzy
                });

                if (!res.success) {
                    throw new Error(res.error || 'Cannot update fuzzy');
                }

                if (isBase) {
                    setFuzzyState(res.affected > 0 ? fuzzy : 0);
                } else {
                    setFuzzyState(fuzzy);
                }

            } catch (err) {
                setFuzzyState(previousState);
                alert(err.message);

            } finally {
                check.disabled = isBase ? !resp.can_comment : !editOK;
                updateUntranslatedCount();
            }
        });
    });
    updateUntranslatedCount();
    
    const previousVersion = document.getElementById('verFilter').value || '1.0';

    allVersions.add('1.0');
    buildVersionFilter();

    if (allVersions.has(previousVersion)) {
        document.getElementById('verFilter').value = previousVersion;
    }

    document.querySelectorAll('.lang-li').forEach(inp => {
        if (inp.getAttribute('data-code') === activeLang) inp.classList.add('active');
        else inp.classList.remove('active');
    })
    filterByKey();
    filterByString();
}
document.addEventListener('DOMContentLoaded', async () => {
    await getConfig();
    activeResource = Number(
        localStorage.getItem(resourceStorageKey) || 0
    );
    await loadResources();
    loadUsers();
    loadLangs();
    await loadGlossary();
});

function updateUntranslatedCount() {
    const all = document.querySelectorAll('.string-inp');
    let un = 0, fz = 0, tr = 0;

    all.forEach(inp => {
        const val = inp.value.trim();
        const fuzzy = inp.classList.contains('fuzzy');

        inp.classList.remove('translated', 'untranslated');

        if (!val) {
            inp.classList.add('untranslated');
            un++;
        } else if (fuzzy) {
            inp.classList.add('fuzzy');
            fz++;
            tr++;
        } else {
            inp.classList.add('translated');
            tr++;
        }
    });

    document.getElementById('unCount').textContent = un;
    document.getElementById('fuzzyCount').textContent = fz;
    return tr;
}

function updateLanguageCounter(lang, translated) {
    const count = document.querySelector('.lang-li[data-code="' + lang + '"] .lang-progress');
    if (count) {
        var _count = count.textContent.split('/');
        count.textContent = translated + '/' + +_count[1];
        const bar = document.querySelector('.lang-li[data-code="' + lang + '"] .bar .fill');
        bar.style.width = Math.round((translated) / +_count[1] * 100) + '%';
    }
}

let unIdx = 0;
function scrollToUntranslated(dir) {
    const un = Array.from(
        document.querySelectorAll('.string-inp.untranslated')
    ).filter(inp => inp.closest('.string').style.display !== 'none');
    if (un.length === 0) return;
    unIdx = unIdx < 0
        ? (dir > 0 ? 0 : un.length - 1)
        : (unIdx + dir + un.length) % un.length;
    un[unIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    un[unIdx].focus();
}
let fuIdx = 0;
function scrollToFuzzy(dir) {
    const un = Array.from(
        document.querySelectorAll('.string-inp.fuzzy')
    ).filter(inp => inp.closest('.string').style.display !== 'none');
    if (un.length === 0) return;
    fuIdx = fuIdx < 0
        ? (dir > 0 ? 0 : un.length - 1)
        : (fuIdx + dir + un.length) % un.length;
    un[fuIdx].scrollIntoView({ behavior: 'smooth', block: 'center' });
    un[fuIdx].focus();
}

document.getElementById('prevUn').onclick = () => scrollToUntranslated(-1);
document.getElementById('nextUn').onclick = () => scrollToUntranslated(1);
document.getElementById('prevFu').onclick = () => scrollToFuzzy(-1);
document.getElementById('nextFu').onclick = () => scrollToFuzzy(1);

let allVersions = new Set(['1.0']);

function buildVersionFilter() {
    const sel = document.getElementById('verFilter');
    sel.innerHTML = [...allVersions].sort((a, b) => parseFloat(a) - parseFloat(b))
        .map(v => `<option value="${v}">${v}+ ▾</option>`).join('');
    sel.value = '1.0';
    sel.onchange = loadStrings;
}

function escapeHTML(str) {
    return (str || '').replace(/&/g, '&amp;')
        .replace(/"/g, '&quot;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;');
}

async function getConfig() {
    config = await jget('api.php?action=config')
    setUIfromConfig();
    initQuickSave();
}

function setUIfromConfig() {
    document.querySelector('.logo_t2').textContent = config.project_name;
    document.title = "Babylon • " + config.project_name;
    document.getElementById('verFilter').style.display = config.use_versions ? 'block' : 'none';
    loadRules();

    if (config.custom_names) {
        if (config.custom_names.languages)
            document.getElementById('tr_langs').textContent = config.custom_names.languages;
        if (config.custom_names.translators)
            document.getElementById('tr_translators').textContent = config.custom_names.translators;
        if (config.custom_names.resources)
            document.getElementById('tr_resources').textContent = config.custom_names.resources;
        if (config.custom_names.glossary)
            document.getElementById('glossaryBtn').textContent = config.custom_names.glossary;
            document.getElementById('tr_glossary').textContent = config.custom_names.glossary;
        if (config.custom_names.greeting)
            document.getElementById('tr_greeting').textContent = config.custom_names.greeting.replace('username', current_user);
        if (config.custom_names.password)
            document.getElementById('pwd').textContent = config.custom_names.password;
        if (config.custom_names.admin) {
            if (document.getElementById('tr_admin') != null)
                document.getElementById('tr_admin').textContent = config.custom_names.admin;
        }
        if (config.custom_names.exit)
            document.getElementById('tr_exit').textContent = config.custom_names.exit;
    }
}

function deleteString(sid) {
    fetch('api.php?action=string_delete', {
      method: 'POST',
      body: new URLSearchParams({ id: sid })
    })
      .then(r => r.json())
      .then(res => {
        loadResources();
        loadLangs();
        loadStrings();
      });
}

function filterByKey() {
    const query = document.getElementById('keySearch')
        .value.trim().toLowerCase();

    document.querySelectorAll('#stringsList .string').forEach(row => {
        const key = row.querySelector('.string-key').getAttribute("meta-key").toLowerCase();

        const visible = key.includes(query);

        row.style.display = visible ? '' : 'none';

        if (visible) {
            row.querySelectorAll('.string-inp, .comment-inp')
                .forEach(autoResize);
        }
    });

    unIdx = -1;
    fuIdx = -1;
}

function filterByString() {
    const query = document.getElementById('stringSearch')
        .value.trim().toLowerCase();

    document.querySelectorAll('#stringsList .string').forEach(row => {
        const translated = row.querySelector('.string-inp').textContent.toLowerCase();
        const original = row.querySelector('.string-en')?.textContent?.toLowerCase() ?? "";

        const visible = translated.includes(query) || original.includes(query);

        row.style.display = visible ? '' : 'none';

        if (visible) {
            row.querySelectorAll('.string-inp, .comment-inp')
                .forEach(autoResize);
        }
    });

    unIdx = -1;
    fuIdx = -1;
}

const newStringBtn = document.getElementById('newString');

if (newStringBtn) {
    const dialog = document.getElementById('newStringDialog');
    const form = document.getElementById('newStringForm');
    const error = document.getElementById('newStringError');
    const submit = document.getElementById('newStringSubmit');

    newStringBtn.onclick = () => {
        form.reset();
        error.textContent = '';

        document.getElementById('newStringVersionBlock').hidden =
            !config.use_versions;

        dialog.showModal();
        document.getElementById('newStringKey').focus();
    };

    document.getElementById('newStringCancel').onclick = () => {
        if (!submit.disabled) dialog.close();
    };

    dialog.addEventListener('cancel', e => {
        if (submit.disabled) e.preventDefault();
    });

    form.onsubmit = async e => {
        e.preventDefault();

        const key = document.getElementById('newStringKey').value.trim();
        const value = document.getElementById('newStringValue').value;
        const version = document.getElementById('newStringVersion').value;

        error.textContent = '';
        submit.disabled = true;

        try {
            const res = await jpost('api.php?action=new_string', {
                key,
                value,
                version,
                resource: activeResource
            });

            if (!res.success) {
                error.textContent = res.error || 'Cannot create string';
                return;
            }

            dialog.close();

            try {
                // Switch to base language.
                activeLang = config.base_language || 'en';

                // Reset search and version filters.
                document.getElementById('keySearch').value = '';
                document.getElementById('stringSearch').value = '';
                document.getElementById('verFilter').value = '1.0';

                // Refresh language progress and string list.
                await loadResources();
                await loadLangs();
                await loadStrings();

                // Find and scroll to the new string.
                const inp = document.querySelector(
                    `.string-inp[data-id="${res.id}"]`
                );

                if (inp) {
                    inp.closest('.string').scrollIntoView({
                        behavior: 'smooth',
                        block: 'center'
                    });

                    inp.focus();
                }
            } catch (err) {
                alert('String created, but refreshing failed. Reload the page.');
                console.error(err);
            }

        } catch (err) {
            error.textContent = 'Server error. Check whether the key was created.';
            console.error(err);
        } finally {
            submit.disabled = false;
        }
    };
}

function loadRules() {
    const rules = config.translation_rules;
    const section = document.getElementById('rulesSidebar');
    const list = document.getElementById('rulesListSidebar');

    list.replaceChildren();

    if (!Array.isArray(rules) || !rules.length) {
        section.hidden = true;
        return;
    }

    for (const rule of rules) {
        const li = document.createElement('li');
        li.textContent = rule;
        list.appendChild(li);
    }

    section.hidden = false;
}

async function loadResources() {
    const lang = activeLang || config.base_language;

    const rows = await jget(
        'api.php?action=resources&lang=' +
        encodeURIComponent(lang)
    );

    if (!Array.isArray(rows)) {
        throw new Error(rows.error || 'Cannot load resources');
    }

    resources = rows;

    // Restore or validate the selected resource.
    if (!resources.some(r => +r.id === activeResource)) {
        activeResource = Number(resources[0]?.id || 0);
    }

    localStorage.setItem(
        resourceStorageKey,
        String(activeResource)
    );

    document.getElementById('resourcesSidebar').hidden =
        resources.length <= 1;

    renderResourceTree();
}

function createResourceItem(resource) {
    const item = document.createElement('div');

    item.className = 'resource-item';
    item.dataset.id = resource.id;

    item.classList.toggle(
        'active',
        +resource.id === activeResource
    );

    item.innerHTML = `
        <div class="resource-name"></div>
        <div class="resource-count"></div>
        <div class="bar">
            <div class="fill"></div>
        </div>
    `;

    item.querySelector('.resource-name').textContent =
        resource.name;
    
    item.querySelector('.resource-count').textContent =
        `${resource.done}/${resource.total}`;

    item.querySelector('.fill').style.width =
        `${resource.progress}%`;

    item.addEventListener('click', () => {
        selectResource(+resource.id);
    });

    return item;
}

function renderResourceTree() {
    const box = document.getElementById('resourcesList');
    box.replaceChildren();

    const rendered = new Set();

    function appendResources(container, parent) {
        for (const r of resources) {
            if (r.parent !== parent) continue;

            container.appendChild(createResourceItem(r));
            rendered.add(+r.id);
        }
    }

    function renderFolder(name, children, prefix = '') {
        const path = prefix
            ? `${prefix}/${name}`
            : name;

        const folder = document.createElement('details');
        folder.className = 'resource-folder';
        folder.dataset.path = path;

        const summary = document.createElement('summary');
        summary.textContent = name;
        folder.appendChild(summary);

        const content = document.createElement('div');
        content.className = 'resource-folder-content';
        folder.appendChild(content);

        if (children && Object.keys(children).length) {
            for (const [childName, childTree]
                 of Object.entries(children)) {

                const child = renderFolder(
                    childName,
                    childTree,
                    path
                );

                if (child) content.appendChild(child);
            }
        } else {
            appendResources(content, path);
        }

        // Don't display empty folders.
        if (!content.children.length) {
            return null;
        }

        const selected = resources.find(
            r => +r.id === activeResource
        );

        const containsSelected = selected && (
            selected.parent === path ||
            selected.parent.startsWith(path + '/')
        );

        folder.open =
            openResourceFolders.has(path) ||
            Boolean(containsSelected);

        folder.addEventListener('toggle', () => {
            if (folder.open) {
                openResourceFolders.add(path);
            } else {
                openResourceFolders.delete(path);
            }

            localStorage.setItem(
                folderStorageKey,
                JSON.stringify([...openResourceFolders])
            );
        });

        return folder;
    }

    // Render the configured folder hierarchy.
    for (const [name, children]
         of Object.entries(getResourceTree())) {

        const folder = renderFolder(name, children);

        if (folder) box.appendChild(folder);
    }

    // Render root resources and resources whose
    // configured parent no longer exists.
    for (const r of resources) {
        if (!rendered.has(+r.id)) {
            box.appendChild(createResourceItem(r));
        }
    }
}

async function selectResource(rid) {
    if (rid === activeResource) return;

    if (!resources.some(r => +r.id === rid)) return;

    activeResource = rid;

    localStorage.setItem(
        resourceStorageKey,
        String(rid)
    );

    document.querySelectorAll('.resource-item')
        .forEach(item => {
            item.classList.toggle(
                'active',
                +item.dataset.id === rid
            );
        });

    unIdx = -1;
    fuIdx = -1;

    await loadLangs();
    await loadStrings();
}

function updateResourceCounter(rid, done) {
    const resource = resources.find(r => +r.id === rid);

    if (!resource) return;

    resource.done = done;

    resource.progress = resource.total > 0
        ? 100 * done / resource.total
        : 0;

    const item = document.querySelector(
        `.resource-item[data-id="${rid}"]`
    );

    if (!item) return;

    item.querySelector('.fill')
        .style.width = `${resource.progress}%`;

    item.title = `${resource.done}/${resource.total}`;
}

const globalSearchDialog =
    document.getElementById('globalSearchDialog');

const globalSearchInput =
    document.getElementById('globalSearchInput');

const globalSearchField =
    document.getElementById('globalSearchField');

let globalSearchTimer;
let globalSearchRequest = 0;

document.getElementById('globalSearchBtn')
    .addEventListener('click', () => {
        globalSearchDialog.showModal();
        globalSearchInput.focus();
        globalSearchInput.select();

        runGlobalSearch();
    });

document.getElementById('globalSearchClose')
    .addEventListener('click', () => {
        globalSearchDialog.close();
    });

globalSearchInput.addEventListener('input', () => {
    clearTimeout(globalSearchTimer);

    globalSearchRequest++;

    globalSearchTimer = setTimeout(
        runGlobalSearch,
        250
    );
});

globalSearchField.addEventListener(
    'change',
    runGlobalSearch
);

globalSearchDialog.addEventListener('close', () => {
    clearTimeout(globalSearchTimer);
    globalSearchRequest++;
});

async function runGlobalSearch() {
    const q = globalSearchInput.value.trim();
    const field = globalSearchField.value;

    const request = ++globalSearchRequest;

    const box = document.getElementById(
        'globalSearchResults'
    );

    const status = document.getElementById(
        'globalSearchStatus'
    );

    box.replaceChildren();

    if (!q) {
        status.textContent = '';
        return;
    }

    status.textContent = 'Searching...';

    try {
        const params = new URLSearchParams({
            action: 'search',
            q,
            field,
            lang: activeLang
        });

        const resp = await jget('api.php?' + params);

        if (request !== globalSearchRequest) return;

        if (resp.error) {
            throw new Error(resp.error);
        }

        status.textContent = resp.more
            ? '100+ results. Refine your search.'
            : `${resp.rows.length} results`;

        for (const r of resp.rows) {
            box.appendChild(createSearchResult(r));
        }

    } catch (err) {
        if (request !== globalSearchRequest) return;

        status.textContent = err.message;
    }
}

function createSearchResult(r) {
    const item = document.createElement('button');

    item.type = 'button';
    item.className = 'global-search-result';

    item.innerHTML = `
        <div class="search-resource"></div>
        <div class="search-key"></div>
        <div class="search-source"></div>
        <div class="search-translation"></div>
    `;

    item.querySelector('.search-resource').textContent =
        r.resource_parent
            ? `${r.resource_parent} / ${r.resource_name}`
            : r.resource_name;

    item.querySelector('.search-key').textContent =
        r.key;

    item.querySelector('.search-source').textContent =
        r.english;

    const translation = item.querySelector(
        '.search-translation'
    );

    translation.textContent =
        r.translation || '(untranslated)';

    translation.hidden =
        activeLang === config.base_language;

    item.addEventListener('click', () => {
        openSearchResult(r);
    });

    return item;
}

async function openSearchResult(result) {
    globalSearchDialog.close();

    // Clear local search filters.
    const keySearch = document.getElementById('keySearch');
    if (keySearch) keySearch.value = '';

    const stringSearch = document.getElementById('stringSearch');
    if (stringSearch) stringSearch.value = '';

    const verFilter = document.getElementById('verFilter');
    if (verFilter) verFilter.selectedIndex = 0;

    const rid = Number(result.resource_id);

    if (rid !== activeResource) {
        await selectResource(rid);
    } else {
        await loadStrings();
    }

    // Expand the selected resource's ancestors.
    renderResourceTree();

    const input = document.querySelector(
        `.string-inp[data-id="${Number(result.id)}"]`
    );

    if (!input) return;

    const row = input.closest('.string');

    row.scrollIntoView({
        behavior: 'instant',
        block: 'center'
    });

    row.classList.add('search-highlight');

    setTimeout(() => {
        row.classList.remove('search-highlight');
    }, 2000);
}

document.addEventListener('keydown', e => {
    if (
        (e.ctrlKey || e.metaKey) &&
        e.shiftKey &&
        e.key.toLowerCase() === 'f'
    ) {
        e.preventDefault();

        if (!globalSearchDialog.open) {
            document.getElementById('globalSearchBtn').click();
        }
    }
});

function getStringPresentation(row) {

    const meta = row.metadata;

    const result = {
        key: row.key,
        classes: []
    };

    if (meta?.format !== 'dialogre') {
        return result;
    }

    if (meta.type === 'phrase') {

        result.classes.push('dialog-phrase');

        result.key = [
            row.key,
            'phrase',
            meta.speaker || meta.character
        ].filter(Boolean).join('.');

        if (meta.character === 'narrator') {
            result.classes.push('dialog-narration');
        }

    } else if (meta.type === 'option') {

        const type = meta.isPhrase
            ? 'response'
            : 'option';

        result.key = row.key + '.' + type;

        result.classes.push('dialog-' + type);

        if (meta.showsExit) {
            result.classes.push('dialog-exit');
        }

        if (meta.showsAction) {
            result.classes.push('dialog-action');
        }
    }

    return result;
}

function getResourceTree() {

    // Copy the configured tree without modifying config.
    const tree = JSON.parse(
        JSON.stringify(config.resource_tree || {})
    );

    for (const resource of resources) {

        if (resource.type !== 'dialogre') continue;
        if (!resource.parent) continue;

        const parts = resource.parent
            .split('/')
            .filter(Boolean);

        let branch = tree;

        for (const part of parts) {

            if (
                !Object.hasOwn(branch, part) ||
                Array.isArray(branch[part]) ||
                !branch[part] ||
                typeof branch[part] !== 'object'
            ) {
                Object.defineProperty(branch, part, {
                    value: Object.create(null),
                    enumerable: true,
                    writable: true,
                    configurable: true
                });
            }

            branch = branch[part];
        }
    }

    return tree;
}

function allResourcePaths(tree, prefix = '') {

    const paths = [];

    for (const [name, children] of Object.entries(tree)) {

        const path = prefix
            ? prefix + '/' + name
            : name;

        paths.push(path);

        if (children && typeof children === 'object') {
            paths.push(
                ...allResourcePaths(children, path)
            );
        }
    }

    return paths;
}

function matchesKeyMask(key, mask) {

    const pattern = mask
        .split('*')
        .map(part =>
            part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        )
        .join('.*');

    return new RegExp('^' + pattern + '$').test(key);
}

function getStringHint(key, resourceCode) {

    const fullKey = resourceCode + '.' + key;

    for (const [mask, hint] of Object.entries(
        config.hints || {}
    )) {

        if (
            matchesKeyMask(key, mask) ||
            matchesKeyMask(fullKey, mask)
        ) {
            return hint;
        }
    }

    return '';
}

let glossary = [];
let glossaryRequest = 0;

async function loadGlossary() {

    const request = ++glossaryRequest;
    const lang = activeLang || config.base_language;

    const result = await jget(
        'api.php?action=glossary&lang=' +
        encodeURIComponent(lang)
    );

    if (request !== glossaryRequest) return;

    if (!Array.isArray(result)) {
        throw new Error(
            result.error || 'Cannot load glossary'
        );
    }

    glossary = result;

    document.getElementById('glossaryBtn').hidden =
        glossary.length === 0;

    renderGlossary();
}

function renderGlossary() {

    const box = document.getElementById('glossaryList');

    const query = document.getElementById(
        'glossarySearch'
    ).value.trim().toLowerCase();

    const isBase = activeLang === config.base_language;

    box.replaceChildren();

    for (const group of glossary) {

        const items = group.items.filter(item =>

            [
                group.name,
                item.key,
                item.source,
                item.translation,
                item.comment
            ].join(' ').toLowerCase().includes(query)

        );

        if (!items.length) continue;

        const category = document.createElement('div');
        category.className = 'glossary-category';

        const title = document.createElement('div');
        title.className = 'glossary-category-name';
        title.textContent = group.name;

        category.appendChild(title);

        for (const item of items) {

            const row = document.createElement('div');
            row.className = 'glossary-item';
            row.title = item.key;

            const source = document.createElement('div');
            source.className = 'glossary-source';

            source.textContent = item.missing
                ? item.key
                : item.source;

            row.appendChild(source);

            if (!isBase && !item.missing) {

                const translation =
                    document.createElement('div');

                translation.className =
                    'glossary-translation';

                translation.textContent =
                    item.translation || '—';

                translation.classList.toggle(
                    'untranslated',
                    !item.translation
                );

                translation.classList.toggle(
                    'fuzzy',
                    Boolean(item.fuzzy)
                );

                row.appendChild(translation);
            }

            if (item.comment) {

                const comment =
                    document.createElement('div');

                comment.className = 'glossary-comment';
                comment.textContent = item.comment;

                row.appendChild(comment);
            }

            row.classList.toggle(
                'glossary-missing',
                item.missing
            );

            category.appendChild(row);
        }

        box.appendChild(category);
    }
}

async function toggleGlossary(force) {

    const panel = document.getElementById('glossaryPanel');
    const button = document.getElementById('glossaryBtn');

    if (button.hidden) return;

    const open = force ?? panel.hidden;

    panel.hidden = !open;

    if (open) {

        try {
            await loadGlossary();
        } catch (error) {
            panel.hidden = true;
            alert(error.message);
        }
    }
}

document.getElementById('glossaryBtn')
    .addEventListener('click', () => toggleGlossary());

document.getElementById('glossaryClose')
    .addEventListener('click', () => toggleGlossary(false));

document.getElementById('glossarySearch')
    .addEventListener('input', renderGlossary);

document.addEventListener('keydown', event => {

    if (
        (event.ctrlKey || event.metaKey) &&
        event.shiftKey &&
        event.code === 'KeyG'
    ) {
        event.preventDefault();
        toggleGlossary();
    }
});

function updateGlossaryTerm(fullKey, value, lang) {

    if (lang !== activeLang) return;

    let changed = false;

    for (const group of glossary) {

        for (const item of group.items) {

            if (item.key !== fullKey) continue;

            item.translation = value;

            if (lang === config.base_language) {
                item.source = value;
            }

            changed = true;
        }
    }

    if (changed) {
        renderGlossary();
    }
}