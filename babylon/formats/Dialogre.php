<?php

require_once __DIR__.'/FormatInterface.php';
require_once __DIR__.'/../config.php';
require_once __DIR__.'/../resources.php';

class Dialogre implements FormatInterface {

    public static function name(): string {
        return 'Dialogre';
    }

    public static function fileExtension(): string {
        return 'dlg';
    }

    public static function mimeType(): string {
        return 'application/json';
    }

    public static function menu(): array {
        return [
            [
                'text',
                'Resources are created automatically from dialogue files.'
            ],
            ['by_lang_import', 'import dialogue'],
            ['quick_dialog_update', 'quick dialog update']
        ];
    }

    public function export(
        string $lang,
        PDO $db,
        ?int $resourceId = null
    ): string {
        throw new RuntimeException(
            'Dialogre export is not supported'
        );
    }

    private function readingOrder(array $data): array {

        $blocks = [];
        $outgoing = [];
        $visited = [];
        $ordered = [];

        foreach ($data['blocks'] as $block) {
            $id = $block['id'] ?? null;

            if (!is_string($id) || $id === '') {
                throw new RuntimeException('Invalid block ID');
            }

            if (isset($blocks[$id])) {
                throw new RuntimeException(
                    'Duplicate block ID: '.$id
                );
            }

            $blocks[$id] = $block;
        }

        foreach ($data['edges'] as $edge) {
            $from = $edge['from'] ?? '';
            $to = $edge['to'] ?? '';

            if (!isset($blocks[$from], $blocks[$to])) {
                continue;
            }

            $outgoing[$from][] = [
                'to' => $to,
                'order' => (int)($edge['order'] ?? 0)
            ];
        }

        foreach ($outgoing as &$edges) {
            usort($edges, function ($a, $b) {
                return $a['order'] <=> $b['order'];
            });
        }

        unset($edges);

        $visit = function ($id) use (
            &$visit,
            &$visited,
            &$ordered,
            $blocks,
            $outgoing
        ) {
            if (isset($visited[$id])) {
                return;
            }

            $visited[$id] = true;
            $ordered[] = $blocks[$id];

            foreach ($outgoing[$id] ?? [] as $edge) {
                $visit($edge['to']);
            }
        };

        // Start with the actual entry points.
        foreach ($blocks as $id => $block) {
            if (($block['type'] ?? '') === 'start') {
                $visit($id);
            }
        }

        // Include disconnected and unfinished branches.
        foreach ($blocks as $id => $block) {
            $visit($id);
        }

        return $ordered;
    }

    public function import(
        string $filePath,
        string $lang,
        PDO $db,
        int $resourceId
    ): array {
        $ownTransaction = !$db->inTransaction();
        $config = loadConfig();
        $baseLang = $config['base_language'] ?? 'en';
        $isBase = $lang === $baseLang;

        if (!resourceExists($db, $resourceId)) {
            return ['error' => 'Invalid resource'];
        }

        $stats = [
            'added' => 0,
            'updated' => 0,
            'unchanged' => 0,
            'removed' => 0,
            'skipped' => 0
        ];

        try {

            $raw = file_get_contents($filePath);

            if ($raw === false) {
                throw new RuntimeException(
                    'Cannot read dialogue file'
                );
            }

            $data = json_decode(
                $raw,
                true,
                512,
                JSON_THROW_ON_ERROR
            );

            if (
                ($data['formatVersion'] ?? null) !== 1 ||
                !is_array($data['blocks'] ?? null) ||
                !is_array($data['edges'] ?? null)
            ) {
                throw new RuntimeException(
                    'Invalid or unsupported Dialogre file'
                );
            }

            $ordered = $this->readingOrder($data);

            $entries = [];
            $position = 0;

            foreach ($ordered as $block) {

                $type = $block['type'] ?? '';

                if (!in_array($type, ['phrase', 'option'], true)) {
                    continue;
                }

                $text = $block['text'] ?? null;
                $localized = $block['localizedText'] ?? '';

                if (
                    !is_string($text) ||
                    !is_string($localized)
                ) {
                    throw new RuntimeException(
                        'Invalid text in block '.$block['id']
                    );
                }

                if (trim($text) === '') {
                    continue;
                }

                $metadata = [
                    'format' => 'dialogre',
                    'type' => $type
                ];

                if ($type === 'phrase') {
                    $metadata['character'] =
                        $block['character'] ?? '';
                }

                if ($type === 'option') {
                    $metadata['isPhrase'] =
                        (bool)($block['isPhrase'] ?? false);

                    $metadata['showsExit'] =
                        (bool)($block['showsExit'] ?? false);

                    $metadata['showsAction'] =
                        (bool)($block['showsAction'] ?? false);
                }

                if (!empty($block['comment'])) {
                    $metadata['comment'] = $block['comment'];
                }

                $entries[$block['id']] = [
                    'text' => $text,
                    'localized' => $localized,
                    'sort_order' => $position++,
                    'metadata' => json_encode(
                        $metadata,
                        JSON_UNESCAPED_UNICODE |
                        JSON_UNESCAPED_SLASHES |
                        JSON_THROW_ON_ERROR
                    )
                ];
            }

            // Resolve selected language.
            $st = $db->prepare(
                'SELECT id FROM languages WHERE code=?'
            );

            $st->execute([$lang]);
            $lid = $st->fetchColumn();

            if (!$lid) {
                throw new RuntimeException('Invalid language');
            }

            $st->execute([$baseLang]);
            $baseLid = $st->fetchColumn();

            if (!$baseLid) {
                throw new RuntimeException(
                    'Invalid base language'
                );
            }

            if ($ownTransaction) {
                $db->beginTransaction();
            }

            // Load existing strings in this resource.
            $st = $db->prepare(
                'SELECT id, skey, english, metadata
                 FROM strings WHERE resource_id=?'
            );

            $st->execute([$resourceId]);

            $existing = [];

            foreach ($st->fetchAll(PDO::FETCH_ASSOC) as $row) {
                $existing[$row['skey']] = $row;
            }

            // Protect ordinary resources from accidental sync.
            foreach ($existing as $row) {

                $meta = json_decode(
                    $row['metadata'] ?? '',
                    true
                );

                if (($meta['format'] ?? '') !== 'dialogre') {
                    throw new RuntimeException(
                        'Selected resource contains non-dialogue strings'
                    );
                }
            }

            if ($isBase) {

                $insert = $db->prepare(
                    'INSERT INTO strings(
                        resource_id,
                        skey,
                        english,
                        version,
                        metadata,
                        sort_order
                    ) VALUES(?,?,?,?,?,?)'
                );

                $update = $db->prepare(
                    'UPDATE strings SET
                        english=?,
                        metadata=?,
                        sort_order=?
                     WHERE id=?'
                );

                $fuzzy = $db->prepare(
                    'UPDATE translations SET fuzzy=1
                     WHERE string_id=?
                     AND language_id != ?
                     AND value IS NOT NULL
                     AND value != ""'
                );

                foreach ($entries as $key => $entry) {

                    if (!isset($existing[$key])) {

                        $insert->execute([
                            $resourceId,
                            $key,
                            $entry['text'],
                            '1.0',
                            $entry['metadata'],
                            $entry['sort_order']
                        ]);

                        $stats['added']++;
                        continue;
                    }

                    $old = $existing[$key];

                    $changed =
                        $old['english'] !== $entry['text'];

                    $update->execute([
                        $entry['text'],
                        $entry['metadata'],
                        $entry['sort_order'],
                        $old['id']
                    ]);

                    if ($changed) {

                        $stats['updated']++;

                        if ($config['auto_fuzzy'] ?? true) {
                            $fuzzy->execute([
                                $old['id'],
                                $baseLid
                            ]);
                        }

                    } else {
                        $stats['unchanged']++;
                    }
                }

                // Remove blocks no longer present.
                $deleteTr = $db->prepare(
                    'DELETE FROM translations
                     WHERE string_id=?'
                );

                $deleteStr = $db->prepare(
                    'DELETE FROM strings WHERE id=?'
                );

                foreach ($existing as $key => $old) {

                    if (isset($entries[$key])) {
                        continue;
                    }

                    $deleteTr->execute([$old['id']]);
                    $deleteStr->execute([$old['id']]);

                    $stats['removed']++;
                }

            } else {

                // Import localizedText into selected language.
                $upsert = $db->prepare(
                    'INSERT INTO translations(
                        string_id, language_id, value
                    ) VALUES(?,?,?)
                    ON CONFLICT(string_id,language_id)
                    DO UPDATE SET value=excluded.value'
                );

                foreach ($entries as $key => $entry) {

                    if (
                        !isset($existing[$key]) ||
                        trim($entry['localized']) === ''
                    ) {
                        $stats['skipped']++;
                        continue;
                    }

                    $upsert->execute([
                        $existing[$key]['id'],
                        $lid,
                        $entry['localized']
                    ]);

                    $stats['updated']++;
                }
            }

            if ($ownTransaction) {
                $db->commit();
            }

            return array_merge(
                ['success' => true],
                $stats
            );

        } catch (Throwable $e) {

            if ($ownTransaction && $db->inTransaction()) {
                $db->rollBack();
            }

            return ['error' => $e->getMessage()];
        }
    }

    public function importAuto(
        string $filePath,
        string $filename,
        string $lang,
        PDO $db,
        ?string $directory = null
    ): array {
        $config = loadConfig();
        $cfg = $config['config_dialogre'] ?? [];

        $baseLang = $config['base_language'] ?? 'en';
        $prefix = $cfg['resource_prefix'] ?? 'dlg_';
        $root = $cfg['root_folder'] ?? 'Dialogues';

        $isBase = $lang === $baseLang;

        try {

            // Identify the resource by its original filename.
            $extension = strtolower(
                pathinfo($filename, PATHINFO_EXTENSION)
            );

            if ($extension !== 'dlg') {
                throw new RuntimeException(
                    'Expected a .dlg file'
                );
            }

            $basename = pathinfo(
                $filename,
                PATHINFO_FILENAME
            );

            $code = $prefix . $basename;

            if (!validResourceCode($code)) {
                throw new RuntimeException(
                    'Invalid dialogue filename: '.$filename
                );
            }

            // Read the dialogue name.
            $data = json_decode(
                file_get_contents($filePath),
                true,
                512,
                JSON_THROW_ON_ERROR
            );

            $name = trim($data['dialogName'] ?? '');

            if ($name === '') {
                throw new RuntimeException(
                    'Dialogue name must not be empty'
                );
            }

            // Validate relative directory.
            $parent = $root;

            if ($directory !== null && $directory !== '') {

                $directory = str_replace('\\', '/', $directory);
                $parts = explode('/', trim($directory, '/'));

                foreach ($parts as $part) {
                    if (
                        $part === '' ||
                        $part === '.' ||
                        $part === '..'
                    ) {
                        throw new RuntimeException(
                            'Invalid dialogue directory'
                        );
                    }
                }

                $parent .= '/' . implode('/', $parts);
            }

            $db->beginTransaction();

            // Find an existing resource.
            $st = $db->prepare(
                'SELECT id, name, parent, type
                FROM resources WHERE code=?'
            );

            $st->execute([$code]);

            $resource = $st->fetch(PDO::FETCH_ASSOC);
            $created = false;

            if ($resource) {

                if ($resource['type'] !== 'dialogre') {
                    throw new RuntimeException(
                        'Resource code already used: '.$code
                    );
                }

                $rid = (int)$resource['id'];

                if ($isBase) {

                    // Manual imports preserve existing folder.
                    if ($directory === null) {
                        $parent = $resource['parent'];
                    }

                    $db->prepare(
                        'UPDATE resources
                        SET name=?, parent=?
                        WHERE id=?'
                    )->execute([
                        $name,
                        $parent,
                        $rid
                    ]);
                }

            } else {

                if (!$isBase) {
                    throw new RuntimeException(
                        'Import the base dialogue first'
                    );
                }

                $db->prepare(
                    'INSERT INTO resources(
                        code, name, parent, type
                    ) VALUES(?,?,?,?)'
                )->execute([
                    $code,
                    $name,
                    $parent,
                    'dialogre'
                ]);

                $rid = (int)$db->lastInsertId();
                $created = true;
            }

            // Synchronize the actual dialogue strings.
            $result = $this->import(
                $filePath,
                $lang,
                $db,
                $rid
            );

            if (empty($result['success'])) {
                throw new RuntimeException(
                    $result['error'] ?? 'Import failed'
                );
            }

            $db->commit();

            return array_merge($result, [
                'resource_id' => $rid,
                'resource_code' => $code,
                'resource_created' => $created
            ]);

        } catch (Throwable $e) {

            if ($db->inTransaction()) {
                $db->rollBack();
            }

            return ['error' => $e->getMessage()];
        }
    }
}