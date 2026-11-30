let dialogUpdateRunning = false;
let missingDialogCodes = new Set();

function dialogStorageKey(type) {
    return JSON.stringify([
        location.pathname,
        config.project_name,
        'dialogre',
        type
    ]);
}

async function getDialogDirectory(forcePick = false) {

    const key = dialogStorageKey('directory');

    let handle = forcePick
        ? null
        : await getFileHandle(key);

    if (handle) {

        const options = { mode: 'read' };

        if (
            await handle.queryPermission(options) === 'granted' ||
            await handle.requestPermission(options) === 'granted'
        ) {
            return handle;
        }
    }

    handle = await window.showDirectoryPicker({
        mode: 'read'
    });

    await storeFileHandle(key, handle);

    return handle;
}

async function scanDialogDirectory(handle, path = '') {

    const files = [];

    for await (const entry of handle.values()) {

        if (entry.kind === 'directory') {

            const subpath = path
                ? path + '/' + entry.name
                : entry.name;

            files.push(
                ...await scanDialogDirectory(entry, subpath)
            );

        } else if (
            entry.kind === 'file' &&
            entry.name.toLowerCase().endsWith('.dlg')
        ) {

            const file = await entry.getFile();

            files.push({
                file,
                name: entry.name,
                directory: path,
                path: path
                    ? path + '/' + entry.name
                    : entry.name,
                modified: file.lastModified,
                size: file.size
            });
        }
    }

    return files;
}

function dialogResourceCode(filename) {

    const prefix =
        config.config_dialogre?.resource_prefix ?? 'dlg_';

    return prefix + filename.replace(/\.dlg$/i, '');
}

function loadDialogCache() {

    try {
        return JSON.parse(
            localStorage.getItem(
                dialogStorageKey('timestamps')
            ) || '{}'
        );
    } catch {
        return {};
    }
}

function saveDialogCache(cache) {

    localStorage.setItem(
        dialogStorageKey('timestamps'),
        JSON.stringify(cache)
    );
}

async function uploadDialog(entry) {

    const fd = new FormData();

    fd.append('format', 'dialogre');
    fd.append('lang', config.base_language);
    fd.append('file', entry.file, entry.name);
    fd.append('directory', entry.directory);

    const response = await fetch(
        'api.php?action=import',
        {
            method: 'POST',
            body: fd
        }
    );

    const result = await response.json();

    if (!response.ok || !result.success) {
        throw new Error(
            result.error || 'Dialogue import failed'
        );
    }

    return result;
}

async function quickDialogUpdate(
    forcePick = false,
    forceUpdate = false
) {

    if (dialogUpdateRunning) return;

    const status = document.getElementById(
        'quickDialogStatus'
    );

    const button = document.getElementById(
        'quickDialogUpdate'
    );

    dialogUpdateRunning = true;

    if (button) button.disabled = true;

    const setStatus = text => {
        if (status) status.textContent = text;
    };

    try {

        setStatus('Opening directory...');

        const handle = await getDialogDirectory(forcePick);

        setStatus('Scanning dialogues...');

        const files = await scanDialogDirectory(handle);

        files.sort((a, b) =>
            a.path.localeCompare(b.path)
        );

        // Validate filenames before importing anything.
        const seen = new Map();

        for (const entry of files) {

            entry.code = dialogResourceCode(entry.name);

            if (!/^[a-z0-9_-]+$/.test(entry.code)) {
                throw new Error(
                    'Invalid filename: ' + entry.path
                );
            }

            if (seen.has(entry.code)) {
                throw new Error(
                    'Duplicate dialogue filenames:\n' +
                    seen.get(entry.code) + '\n' +
                    entry.path
                );
            }

            seen.set(entry.code, entry.path);
        }

        // Get current server resources.
        const resources = await jget(
            'api.php?action=resources&lang=' +
            encodeURIComponent(config.base_language)
        );

        const serverResources = new Map(
            resources.map(r => [r.code, r])
        );

        const cache = loadDialogCache();

        const stats = {
            created: 0,
            updated: 0,
            unchanged: 0,
            added: 0,
            modified: 0,
            removed: 0,
            errors: [],
            missing: []
        };

        const root =
            config.config_dialogre?.root_folder ?? 'Dialogues';

        for (let i = 0; i < files.length; i++) {

            const entry = files[i];
            const previous = cache[entry.code];

            const resource = serverResources.get(
                entry.code
            );

            const expectedParent = entry.directory
                ? root + '/' + entry.directory
                : root;

            setStatus(
                `${i + 1}/${files.length}: ${entry.name}`
            );

            const unchanged =
                !forceUpdate &&
                resource?.type === 'dialogre' &&
                resource.parent === expectedParent &&
                previous &&
                previous.modified === entry.modified &&
                previous.size === entry.size &&
                previous.directory === entry.directory;

            if (unchanged) {
                stats.unchanged++;
                continue;
            }

            try {

                const result = await uploadDialog(entry);

                if (result.resource_created) {
                    stats.created++;
                } else {
                    stats.updated++;
                }

                stats.added += Number(result.added || 0);
                stats.modified += Number(result.updated || 0);
                stats.removed += Number(result.removed || 0);

                // Remember only successful imports.
                cache[entry.code] = {
                    modified: entry.modified,
                    size: entry.size,
                    directory: entry.directory
                };

                saveDialogCache(cache);

            } catch (error) {

                stats.errors.push({
                    file: entry.path,
                    error: error.message
                });
            }
        }

        // Report missing files, but preserve their resources.
        for (const resource of resources) {

            if (
                resource.type === 'dialogre' &&
                !seen.has(resource.code)
            ) {
                stats.missing.push(resource);
            }
        }

        setStatus(
            `${stats.created} new, ` +
            `${stats.updated} updated, ` +
            `${stats.unchanged} unchanged, ` +
            `${stats.errors.length} errors` +
            (
                stats.missing.length
                    ? `, ${stats.missing.length} missing`
                    : ''
            )
        );

        console.log('Dialogue update:', stats);

        if (stats.errors.length) {

            alert(
                stats.errors.map(e =>
                    e.file + ': ' + e.error
                ).join('\n')
            );
        }
        
        renderDialogUpdateReport(stats);
        await loadDialogResources();
        return stats;

    } catch (error) {

        if (error.name === 'AbortError') {
            setStatus('');
        } else {
            setStatus('Update failed');
            alert(error.message);
        }

    } finally {

        dialogUpdateRunning = false;

        if (button) button.disabled = false;
    }
}

document.addEventListener('click', event => {

    const button = event.target.closest(
        '#quickDialogUpdate'
    );

    if (!button) return;

    quickDialogUpdate(
        false,
        event.shiftKey
    );
});

document.addEventListener('contextmenu', event => {

    const button = event.target.closest(
        '#quickDialogUpdate'
    );

    if (!button) return;

    event.preventDefault();

    quickDialogUpdate(true, true);
});