<?php

function resourceParents(array $tree, string $prefix = ''): array {
    $result = [];

    foreach ($tree as $name => $children) {
        $path = $prefix === ''
            ? $name
            : $prefix . '/' . $name;

        if (empty($children)) {
            $result[] = $path;
        } elseif (is_array($children)) {
            $result = array_merge(
                $result,
                resourceParents($children, $path)
            );
        }
    }

    return $result;
}

function validResourceParent(string $parent, array $config): bool {
    return $parent === '' || in_array(
        $parent,
        resourceParents($config['resource_tree'] ?? []),
        true
    );
}

function validResourceCode(string $code): bool {
    return preg_match('/^[a-z0-9_-]+$/D', $code) === 1;
}

function resourceExists(PDO $db, int $rid): bool {
    $st = $db->prepare('SELECT id FROM resources WHERE id=?');
    $st->execute([$rid]);
    return $st->fetchColumn() !== false;
}

function defaultResourceId(PDO $db): int {
    return (int)$db->query(
        'SELECT id FROM resources ORDER BY id LIMIT 1'
    )->fetchColumn();
}