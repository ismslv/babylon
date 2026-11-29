<?php
session_start();

// session check
if (!isset($_SESSION['uid'])) {
    http_response_code(403);
    echo json_encode(['error' => 'unauthorized']);
    exit;
}

$uid = $_SESSION['uid'];

$db = require 'init.php';

// Get current user and role from the database.
$st = $db->prepare(
    'SELECT username, role FROM users WHERE id=?'
);
$st->execute([$uid]);
$currentUser = $st->fetch(PDO::FETCH_ASSOC);

if (!$currentUser) {
    session_destroy();
    http_response_code(403);
    echo json_encode(['error' => 'unauthorized']);
    exit;
}

$user = $_SESSION['user'] = $currentUser['username'];
$role = $_SESSION['role'] = $currentUser['role'];

// presence tracking
$db->prepare('INSERT INTO user_presence(user_id,last_seen) VALUES(?,?) 
              ON CONFLICT(user_id) DO UPDATE SET last_seen=?')
   ->execute([$uid, time(), time()]);

// load formats
$formats = [];
foreach (glob(__DIR__.'/formats/*.php') as $file) {
    $cls = basename($file, '.php');
    if ($cls === 'FormatInterface') continue;

    require_once $file;
    if (in_array('FormatInterface', class_implements($cls))) {
        $formats[strtolower($cls)] = new $cls;
    }
}

// helpers
function langsOf(PDO $db, $uid) {
    $st = $db->prepare('SELECT code FROM languages l 
                        JOIN assignments a ON a.language_id=l.id 
                        WHERE a.user_id=?');
    $st->execute([$uid]);
    return $st->fetchAll(PDO::FETCH_COLUMN);
}

$act = $_GET['action'] ?? '';

$adminActions = [
    'add_user',
    'user_rename',
    'user_delete',
    'user_setrole',
    'user_setlangs',

    'add_language',
    'lang_rename',
    'lang_delete',

    'new_string',
    'string_delete',

    'import',
    'export',
    'export_zip',

    'save_comment',
];

if (in_array($act, $adminActions, true) && $role !== 'admin') {
    http_response_code(403);
    echo json_encode(['error' => 'admin access required']);
    exit;
}

$postActions = [
    'add_user',
    'user_rename',
    'user_delete',
    'user_setrole',
    'user_setlangs',

    'add_language',
    'lang_rename',
    'lang_delete',

    'new_string',
    'string_delete',

    'import',
    'save_translation',
    'mark_fuzzy',
    'change_password',

    'save_comment',
];

if (
    in_array($act, $postActions, true) &&
    $_SERVER['REQUEST_METHOD'] !== 'POST'
) {
    http_response_code(405);
    header('Allow: POST');
    echo json_encode(['error' => 'POST required']);
    exit;
}

switch ($act) {
case 'users':
    $rows = $db->query('SELECT id,username,role FROM users')->fetchAll(PDO::FETCH_ASSOC);
    $out = [];
    foreach ($rows as $r) {
        $langs = langsOf($db, $r['id']);
        $last = $db->prepare('SELECT last_seen FROM user_presence WHERE user_id=?');
        $last->execute([$r['id']]);
        $seen = $last->fetchColumn();
        $online = $seen && (time() - $seen) < 60;
        $out[] = [
            'username' => $r['username'],
            'id' => $r['id'],
            'role' => $r['role'],
            'langs' => $langs,
            'online' => $online
        ];
    }
    echo json_encode($out);
    break;

case 'languages':
    $total = max(1, (int)$db->query('SELECT COUNT(*) FROM strings')->fetchColumn());
    $rows = $db->query('SELECT id,code,name FROM languages')->fetchAll(PDO::FETCH_ASSOC);
    foreach ($rows as &$l) {
        if ($l['code'] == $config['base_language']) {
            $done = $db->query("SELECT COUNT(*) FROM strings WHERE english !=''")->fetchColumn();
        } else {
            $done = $db->query("SELECT COUNT(*) FROM translations WHERE language_id={$l['id']} AND value !=''")->fetchColumn();
        }
        $l['done'] = $done;
        $l['total'] = $total;
        $l['progress'] = 100.0 * $done / $total;
    }
    echo json_encode($rows);
    break;

case 'strings':
    $code = strtolower($_GET['lang'] ?? '');
    $st = $db->prepare('SELECT id FROM languages WHERE code=?');
    $st->execute([$code]);
    $lid = $st->fetchColumn();
    if (!$lid) { echo json_encode(['error'=>'invalid lang']); break; }

    $editable = in_array($code, langsOf($db, $uid));
    if ($code == $config['base_language']) {
        $st = $db->prepare(
            'SELECT
                s.id,
                s.skey `key`,
                "" english,
                s.version,
                s.comment,
                s.english translation,

                CASE
                    WHEN COUNT(t.id) = 0 THEN 0
                    WHEN SUM(t.fuzzy) = 0 THEN 0
                    WHEN SUM(t.fuzzy) = COUNT(t.id) THEN 1
                    ELSE 2
                END fuzzy

            FROM strings s
            LEFT JOIN translations t
                ON t.string_id = s.id
                AND t.language_id != ?
                AND t.value IS NOT NULL
                AND t.value != ""

            GROUP BY s.id
            ORDER BY s.id'
        );

        $st->execute([$lid]);
        $rows = $st->fetchAll(PDO::FETCH_ASSOC);

    } else {
        $rows = $db->query(
            "SELECT s.id, s.skey `key`, s.english, s.version,
                    s.comment,
                    t.value translation, IFNULL(t.fuzzy,0) fuzzy
            FROM strings s
            LEFT JOIN translations t
                ON s.id=t.string_id AND t.language_id=$lid"
        )->fetchAll(PDO::FETCH_ASSOC);
    }
    echo json_encode([
        'editable' => $editable,
        'can_comment' => $role === 'admin',
        'rows' => $rows
    ]);
    break;

case 'save_translation':
    $in = json_decode(file_get_contents('php://input'), true);
    $sid = intval($in['string_id'] ?? 0);
    $val = $in['value'] ?? '';
    $code = strtolower($in['lang'] ?? '');

    $st = $db->prepare('SELECT id FROM languages WHERE code=?');
    $st->execute([$code]);
    $lid = $st->fetchColumn();

    if (!$lid || !in_array($code, langsOf($db, $uid))) {
        echo json_encode(['error'=>'not allowed']);
        exit;
    }

    $result = ['success' => true];

    if ($code == $config['base_language']) {

        // Update only if the source text actually changed.
        $st = $db->prepare(
            'UPDATE strings SET english=?
             WHERE id=? AND english IS NOT ?'
        );
        $st->execute([$val, $sid, $val]);

        $changed = $st->rowCount() > 0;

        if ($changed && ($config['auto_fuzzy'] ?? true)) {
            $db->prepare(
                'UPDATE translations SET fuzzy=1
                 WHERE string_id=?
                 AND language_id != ?
                 AND value IS NOT NULL
                 AND value != ""'
            )->execute([$sid, $lid]);
        }

        // Return the current aggregate fuzzy state.
        $st = $db->prepare(
            'SELECT CASE
                WHEN COUNT(*) = 0 THEN 0
                WHEN SUM(fuzzy) = 0 THEN 0
                WHEN SUM(fuzzy) = COUNT(*) THEN 1
                ELSE 2
             END
             FROM translations
             WHERE string_id=?
             AND language_id != ?
             AND value IS NOT NULL
             AND value != ""'
        );

        $st->execute([$sid, $lid]);
        $result['fuzzy'] = (int)$st->fetchColumn();

    } else {

        $db->prepare(
            'INSERT INTO translations(string_id,language_id,value)
             VALUES(?,?,?)
             ON CONFLICT(string_id,language_id)
             DO UPDATE SET value=excluded.value'
        )->execute([$sid, $lid, $val]);

    }

    echo json_encode($result);
    break;

case 'mark_fuzzy':
    $in = json_decode(file_get_contents('php://input'),true);
    $sid = intval($in['string_id'] ?? 0);
    $fuzzy = intval($in['fuzzy'] ?? 0);
    $code = strtolower($in['lang'] ?? '');
    $st = $db->prepare('SELECT id FROM languages WHERE code=?');
    $st->execute([$code]);
    $lid = $st->fetchColumn();
    if (!$lid || !in_array($code, langsOf($db, $uid))) {
        echo json_encode(['error'=>'not allowed']); exit;
    }

    // Base language controls fuzzy status of all translations.
    if ($code === $config['base_language']) {

        if ($role !== 'admin') {
            http_response_code(403);
            echo json_encode(['error' => 'admin access required']);
            break;
        }

        $st = $db->prepare(
            'UPDATE translations
            SET fuzzy=?
            WHERE string_id=?
            AND language_id != ?
            AND value IS NOT NULL
            AND value != ""'
        );

        $st->execute([$fuzzy ? 1 : 0, $sid, $lid]);

        echo json_encode([
            'success' => true,
            'affected' => $st->rowCount()
        ]);

        break;
    }

    $db->prepare('UPDATE translations SET fuzzy=? WHERE string_id=? AND language_id=?')
       ->execute([$fuzzy,$sid,$lid]);
    echo json_encode(['success'=>1]); break;

case 'import':
    $fmt = strtolower($_POST['format']);
    $lang = strtolower($_POST['lang'] ?? '');
    if (!isset($formats[$fmt])) {
        echo json_encode(['error'=>'format']);
        break;
    }
    $res = $formats[$fmt]->import($_FILES['file']['tmp_name'],$lang,$db);
    echo json_encode($res);
    break;

case 'export':
    $fmt  = strtolower($_GET['format'] ?? '');
    $lang = strtolower($_GET['lang'] ?? '');
    if (!isset($formats[$fmt])) {
        echo json_encode(['error'=>'invalid format']); exit;
    }

    if ($lang != '') {
        $st = $db->prepare('SELECT id FROM languages WHERE code=?');
        $st->execute([$lang]);
        $lid = $st->fetchColumn();
        if (!$lid) {
            echo json_encode(['error'=>'invalid language']); exit;
        }
    }

    header('Content-Type: '.$formats[$fmt]::mimeType());
    header('Content-Disposition: attachment; filename="'.$lang.'.'.$formats[$fmt]::fileExtension().'"');
    echo $formats[$fmt]->export($lang, $db);
    exit;

case 'export_zip':
    $fmt  = strtolower($_GET['format'] ?? '');
    if (!isset($formats[$fmt])) {
        echo json_encode(['error'=>'invalid format']); exit;
    }

    $config = loadConfig();
    $project = preg_replace('/\W+/','_', $config['project_name'] ?? 'project');
    $date = date('Ymd');
    $zipName = "{$project}_{$date}.zip";

    $tmpZip = tempnam(sys_get_temp_dir(), 'babylon_zip');
    $zip = new ZipArchive();
    if ($zip->open($tmpZip, ZipArchive::OVERWRITE)!==TRUE) {
        echo json_encode(['error'=>'zip failed']);
        exit;
    }

    $langs = $db->query('SELECT code FROM languages')->fetchAll(PDO::FETCH_COLUMN);

    foreach ($langs as $lang) {
        $content = $formats[$fmt]->export($lang, $db);
        $ext = $formats[$fmt]::fileExtension();
        $zip->addFromString("{$lang}.{$ext}", $content);
    }

    $zip->close();

    header('Content-Type: application/zip');
    header("Content-Disposition: attachment; filename=\"$zipName\"");
    readfile($tmpZip);
    unlink($tmpZip);
    exit;

case 'config':
    echo json_encode($config);
    break;

case 'user_rename':
  $uid = intval($_POST['id'] ?? 0);
  $name = trim($_POST['name'] ?? '');
  $role = ($_POST['role'] === 'admin') ? 'admin' : 'translator';
  $langs = $_POST['langs'] ?? [];
  if (!is_array($langs)) $langs = [$langs];
  if ($uid && $name) {
      $db->prepare('UPDATE users SET username=?,role=? WHERE id=?')->execute([$name,$role,$uid]);
      $db->prepare('DELETE FROM assignments WHERE user_id=?')->execute([$uid]);
      $st = $db->prepare('SELECT id FROM languages WHERE code=?');
      $ins = $db->prepare('INSERT INTO assignments(user_id,language_id) VALUES(?,?)');
      foreach ($langs as $code) {
          $st->execute([$code]);
          if ($lid = $st->fetchColumn()) {
              $ins->execute([$uid, $lid]);
          }
      }
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'user_delete':
  $uid = intval($_POST['id'] ?? 0);
  if ($uid) {
      $db->prepare('DELETE FROM users WHERE id=?')->execute([$uid]);
      $db->prepare('DELETE FROM assignments WHERE user_id=?')->execute([$uid]);
      $db->prepare('DELETE FROM user_presence WHERE user_id=?')->execute([$uid]);
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'user_setrole':
  $uid = intval($_POST['id'] ?? 0);
  $role = ($_POST['role'] === 'admin') ? 'admin' : 'translator';
  if ($uid) {
      $db->prepare('UPDATE users SET role=? WHERE id=?')->execute([$role, $uid]);
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'user_setlangs':
  $uid = intval($_POST['id'] ?? 0);
  $langs = $_POST['langs'] ?? [];
  if (!is_array($langs)) $langs = [$langs];
  if ($uid) {
      $db->prepare('DELETE FROM assignments WHERE user_id=?')->execute([$uid]);
      $st = $db->prepare('SELECT id FROM languages WHERE code=?');
      $ins = $db->prepare('INSERT INTO assignments(user_id,language_id) VALUES(?,?)');
      foreach ($langs as $code) {
          $st->execute([$code]);
          if ($lid = $st->fetchColumn()) {
              $ins->execute([$uid, $lid]);
          }
      }
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'lang_rename':
  $lid = intval($_POST['id'] ?? 0);
  $code = strtolower(trim($_POST['code'] ?? ''));
  $name = trim($_POST['name'] ?? '');

  if (!$code) {
      echo json_encode(['error'=>'missing code']); exit;
  }
  if ($lid && $code) {
      $db->prepare('UPDATE languages SET code=?,name=? WHERE id=?')->execute([$code,$name,$lid]);
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'string_delete':
  $sid = intval($_POST['id'] ?? 0);
  if ($sid) {
      $db->prepare('DELETE FROM translations WHERE string_id=?')->execute([$sid]);
      $db->prepare('DELETE FROM strings WHERE id=?')->execute([$sid]);
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'formats':
  $out = [];
  foreach ($formats as $k => $f) {
    $out[] = [
      'id' => $k,
      'name' => $f::name(),
      'extension' => $f::fileExtension()
    ];
  }
  echo json_encode($out);
  break;

case 'add_user':
  $name = trim($_POST['name'] ?? '');
  $role = ($_POST['role'] === 'admin') ? 'admin' : 'translator';
  $langs = $_POST['langs'] ?? [];
  if (!is_array($langs)) $langs = [$langs];
  if ($name) {
      $pass = password_hash($name, PASSWORD_DEFAULT);
      $db->prepare('INSERT INTO users(username,password,role) VALUES(?,?,?)')
         ->execute([$name, $pass, $role]);
      $uid = $db->lastInsertId();
      $st = $db->prepare('SELECT id FROM languages WHERE code=?');
      $ins = $db->prepare('INSERT INTO assignments(user_id,language_id) VALUES(?,?)');
      foreach ($langs as $code) {
          $st->execute([$code]);
          if ($lid = $st->fetchColumn()) {
              $ins->execute([$uid, $lid]);
          }
      }
      echo json_encode(['success'=>1]);
      exit;
  }
  echo json_encode(['error'=>'bad input']);
  exit;

case 'add_language':
  $code = strtolower(trim($_POST['code'] ?? ''));
  $name = trim($_POST['name'] ?? '');

  if (!$code) {
      echo json_encode(['error'=>'missing code']); exit;
  }

  // fallback to language map
  $langMap = require 'languages.php';
  if (!$name) {
      $name = $langMap[$code] ?? $code;
  }

  $st = $db->prepare('INSERT INTO languages(code,name) VALUES(?,?)');
  try {
      $st->execute([$code, $name]);
      echo json_encode(['success'=>1]);
  } catch (PDOException $e) {
      echo json_encode(['error'=>'language exists']);
  }
  exit;

case 'lang_delete':
  $lid = intval($_POST['id'] ?? 0);
  if (!$lid) {
      echo json_encode(['error'=>'missing id']);
      exit;
  }

  $db->prepare('DELETE FROM translations WHERE language_id=?')->execute([$lid]);
  $db->prepare('DELETE FROM assignments WHERE language_id=?')->execute([$lid]);
  $db->prepare('DELETE FROM languages WHERE id=?')->execute([$lid]);
  echo json_encode(['success'=>1]);
  exit;

case 'format_menu':
    $fmt  = strtolower($_POST['format'] ?? '');
    if (!isset($formats[$fmt])) {
        echo json_encode(['error'=>'invalid format']);
        exit;
    }
    echo json_encode($formats[$fmt]->menu());
    exit;

case 'new_string':
    $in = json_decode(file_get_contents('php://input'), true);

    $key = trim($in['key'] ?? '');
    $val = $in['value'] ?? '';
    $ver = !empty($config['use_versions'])
        ? trim($in['version'] ?? '1.0')
        : '1.0';

    if ($key === '') {
        echo json_encode(['error' => 'key cannot be empty']);
        break;
    }

    if (!preg_match('/^\d+(\.\d+)?$/', $ver)) {
        echo json_encode(['error' => 'invalid version']);
        break;
    }

    $st = $db->prepare(
        'INSERT INTO strings(skey, english, version)
         VALUES(?, ?, ?)
         ON CONFLICT(skey) DO NOTHING'
    );

    $st->execute([$key, $val, $ver]);

    if (!$st->rowCount()) {
        echo json_encode(['error' => 'key already exists']);
        break;
    }

    echo json_encode([
        'success' => true,
        'id' => (int)$db->lastInsertId()
    ]);
    break;

case 'change_password':
    $in = json_decode(file_get_contents('php://input'), true);

    $old = trim($in['old'] ?? '');
    $new = trim($in['new'] ?? '');

    if ($new === '') {
        echo json_encode(['error' => 'New password cannot be empty']);
        break;
    }

    $st = $db->prepare('SELECT password FROM users WHERE id=?');
    $st->execute([$_SESSION['uid']]);
    $hash = $st->fetchColumn();

    if (!$hash) {
        echo json_encode(['error' => 'User not found']);
        break;
    }

    if (!password_verify($old, $hash)) {
        echo json_encode(['error' => 'Wrong current password']);
        break;
    }

    $hash = password_hash($new, PASSWORD_DEFAULT);

    $db->prepare('UPDATE users SET password=? WHERE id=?')
       ->execute([$hash, $_SESSION['uid']]);

    echo json_encode(['success' => true]);
    break;

case 'save_comment':

    $in = json_decode(file_get_contents('php://input'), true);

    $sid = intval($in['string_id'] ?? 0);
    $comment = $in['comment'] ?? '';

    if (!$sid || !is_string($comment)) {
        echo json_encode(['error' => 'bad input']);
        break;
    }

    $db->prepare(
        'UPDATE strings SET comment=? WHERE id=?'
    )->execute([$comment, $sid]);

    echo json_encode(['success' => true]);
    break;

default:
    echo json_encode(['error'=>'bad request']);
}