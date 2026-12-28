-- database: app.sqlite
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO kv VALUES ('ports', '{"local":28962,"tailnet":28962}');
INSERT INTO kv VALUES ('vapid', '{"publicKey":"BE9tHNPPTBHo7wwNUiUIn6e8Fhw_5kqisC5Y105HFgMjzdVrje7aHF7IO9U492rwTgYP8EkCvBx9CYiziJ0ozXk","privateKey":"HXiYAEqgKD_ZWGwObdt9SMd_soQrGi-35_pbBvCKvMQ"}');
CREATE TABLE credentials (
      id TEXT PRIMARY KEY, public_key BLOB NOT NULL, counter INTEGER NOT NULL, transports TEXT NOT NULL
    );
CREATE TABLE sessions (hash TEXT PRIMARY KEY, seen_at INTEGER NOT NULL, device TEXT NOT NULL DEFAULT '');
INSERT INTO sessions VALUES ('6d2345e1e8a00e2baac8c9ec8f86a41d4eda1954c4661adf8b60bf2ff17a4160', 1798548966784, 'iPhone');
CREATE TABLE push_targets (
      endpoint TEXT PRIMARY KEY, p256dh TEXT NOT NULL, auth TEXT NOT NULL,
      session_hash TEXT NOT NULL REFERENCES sessions(hash) ON DELETE CASCADE
    );
INSERT INTO push_targets VALUES ('https://push.example/send/made-up-phone-of-the-mac', 'made-up-p256dh', 'made-up-auth', '6d2345e1e8a00e2baac8c9ec8f86a41d4eda1954c4661adf8b60bf2ff17a4160');
CREATE TABLE invitations (
      hash TEXT PRIMARY KEY, expires_at INTEGER NOT NULL,
      session_hash TEXT REFERENCES sessions(hash) ON DELETE CASCADE
    );
INSERT INTO invitations VALUES ('577160b797d79d54fefa9e751563498c1b34f40febe10064ca22748d33ada451', 1798635366671, '6d2345e1e8a00e2baac8c9ec8f86a41d4eda1954c4661adf8b60bf2ff17a4160');
-- database: projects/01111111-1111-4111-8111-111111111111/app.sqlite
CREATE TABLE kv (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO kv VALUES ('snapshots', '{"101":{"title":"Spell out one hundred and select the email","group":"review","isDraft":false,"head":"bc9735c96e92ced94ce9c644d6c884d9628a1fe7","conflicts":false,"votes":{"aaaaaaaa-0000-4000-8000-000000000001":{"name":"Noor Haddad","vote":0}},"failed":[],"comments":{"5000":1}},"102":{"title":"Correct value five","group":"mine","isDraft":false,"head":"6d4b6c46eadcecbf6c66d89762dd66ad096a7e99","conflicts":false,"votes":{"aaaaaaaa-0000-4000-8000-000000000002":{"name":"Ana Torres","vote":0}},"failed":[],"comments":{"5002":1}},"103":{"title":"Somebody else entirely","group":"other","isDraft":false,"head":"a1101fbb2695a784509e8f8e62aedd6efb46a053","conflicts":false,"votes":{"aaaaaaaa-0000-4000-8000-000000000002":{"name":"Ana Torres","vote":10}},"failed":[],"comments":{}},"104":{"title":"Mine with a failed build and conflicts","group":"mine","isDraft":false,"head":"6d4b6c46eadcecbf6c66d89762dd66ad096a7e99","conflicts":true,"votes":{},"failed":["Unit tests"],"comments":{"5003":1}}}');
INSERT INTO kv VALUES ('runs', '{"newest":9006,"states":{"7990":"waiting","8001":"passed","8002":"passed","8003":"passed","8004":"passed","8005":"passed","8006":"passed","8007":"passed","8008":"passed","8009":"passed","8010":"passed","8011":"passed","8012":"passed","8013":"passed","8014":"passed","8015":"passed","8016":"passed","8017":"passed","8018":"passed","8019":"passed","8020":"passed","8021":"passed","8022":"passed","8023":"passed","8024":"passed","8025":"passed","8026":"passed","8027":"passed","8028":"passed","8029":"passed","8030":"passed","8031":"passed","8032":"passed","8033":"passed","8034":"passed","8035":"passed","8036":"passed","8037":"passed","8038":"passed","8039":"passed","8040":"passed","8041":"passed","8042":"passed","8043":"passed","8044":"passed","9001":"passed","9002":"failed","9003":"failed","9004":"passed","9005":"running","9006":"waiting"},"asked":["approval-prod","approval-disk"]}');
INSERT INTO kv VALUES ('toApprove', '1');
INSERT INTO kv VALUES ('merge:22222222-2222-4222-8222-222222222222', '{"strategy":"squash","deleteSource":false,"transitionWorkItems":true}');
CREATE TABLE viewed (
      pr_id INTEGER NOT NULL, path TEXT NOT NULL, version TEXT NOT NULL, PRIMARY KEY (pr_id, path)
    );
INSERT INTO viewed VALUES (101, 'docs/shot.png', '826766321ce0c2b6eb83cf56be0fd361b08b5eb8');
INSERT INTO viewed VALUES (101, 'src/added.sql', 'aff034b2228cf115ead271e8ae80711b8e025221');
CREATE TABLE activity (
      pr_id INTEGER PRIMARY KEY, active_at INTEGER NOT NULL DEFAULT 0, seen_at INTEGER NOT NULL DEFAULT 0
    );
INSERT INTO activity VALUES (102, 1798548966532, 1798548966533);
INSERT INTO activity VALUES (104, 1798548966532, 0);
CREATE TABLE drafts (
      id TEXT PRIMARY KEY, pr_id INTEGER NOT NULL, anchor TEXT, content TEXT NOT NULL, created_at INTEGER NOT NULL
    );
INSERT INTO drafts VALUES ('line', 101, '{"path":"src/values.ts","side":"right","startLine":100,"endLine":100}', 'Is this number used anywhere?', 1798548966641);
INSERT INTO drafts VALUES ('whole', 101, NULL, 'Nearly there.', 1798548966642);
INSERT INTO drafts VALUES ('mine', 102, NULL, 'Remember the tests.', 1798548966643);
CREATE TABLE prs (
      id INTEGER PRIMARY KEY, repo_id TEXT NOT NULL, text TEXT NOT NULL, pr TEXT NOT NULL
    );
INSERT INTO prs VALUES (101, '22222222-2222-4222-8222-222222222222', '#101 !101 spell out one hundred and select the email ana torres feature/values northwind-shop-app', '{"pullRequestId":101,"repository":{"id":"22222222-2222-4222-8222-222222222222","name":"northwind-shop-app"},"title":"Spell out one hundred and select the email","createdBy":{"id":"aaaaaaaa-0000-4000-8000-000000000002","displayName":"Ana Torres"},"creationDate":"2026-12-29T09:56:05.785Z","status":"active","isDraft":false,"sourceRefName":"refs/heads/feature/values","targetRefName":"refs/heads/main","mergeStatus":"succeeded","lastMergeSourceCommit":{"commitId":"bc9735c96e92ced94ce9c644d6c884d9628a1fe7"},"lastMergeTargetCommit":{"commitId":"139a7612ad5e94a089655368c9f6ed4529376f1d"},"reviewers":[{"id":"aaaaaaaa-0000-4000-8000-000000000001","displayName":"Noor Haddad","vote":0,"isRequired":true}]}');
INSERT INTO prs VALUES (102, '22222222-2222-4222-8222-222222222222', '#102 !102 correct value five noor haddad fix/mine northwind-shop-app', '{"pullRequestId":102,"repository":{"id":"22222222-2222-4222-8222-222222222222","name":"northwind-shop-app"},"title":"Correct value five","createdBy":{"id":"aaaaaaaa-0000-4000-8000-000000000001","displayName":"Noor Haddad"},"creationDate":"2026-12-29T09:56:05.785Z","status":"active","isDraft":false,"sourceRefName":"refs/heads/fix/mine","targetRefName":"refs/heads/main","mergeStatus":"succeeded","lastMergeSourceCommit":{"commitId":"6d4b6c46eadcecbf6c66d89762dd66ad096a7e99"},"lastMergeTargetCommit":{"commitId":"139a7612ad5e94a089655368c9f6ed4529376f1d"},"reviewers":[{"id":"aaaaaaaa-0000-4000-8000-000000000002","displayName":"Ana Torres","vote":0}],"autoCompleteSetBy":{"id":"aaaaaaaa-0000-4000-8000-000000000001","displayName":"Noor Haddad"}}');
INSERT INTO prs VALUES (103, '22222222-2222-4222-8222-222222222222', '#103 !103 somebody else entirely lee park feature/values northwind-shop-app', '{"pullRequestId":103,"repository":{"id":"22222222-2222-4222-8222-222222222222","name":"northwind-shop-app"},"title":"Somebody else entirely","createdBy":{"id":"aaaaaaaa-0000-4000-8000-000000000003","displayName":"Lee Park"},"creationDate":"2026-12-29T09:56:05.785Z","status":"active","isDraft":false,"sourceRefName":"refs/heads/feature/values","targetRefName":"refs/heads/main","mergeStatus":"succeeded","lastMergeSourceCommit":{"commitId":"a1101fbb2695a784509e8f8e62aedd6efb46a053"},"lastMergeTargetCommit":{"commitId":"139a7612ad5e94a089655368c9f6ed4529376f1d"},"reviewers":[{"id":"aaaaaaaa-0000-4000-8000-000000000002","displayName":"Ana Torres","vote":10}]}');
INSERT INTO prs VALUES (104, '22222222-2222-4222-8222-222222222222', '#104 !104 mine with a failed build and conflicts noor haddad fix/mine northwind-shop-app', '{"pullRequestId":104,"repository":{"id":"22222222-2222-4222-8222-222222222222","name":"northwind-shop-app"},"title":"Mine with a failed build and conflicts","createdBy":{"id":"aaaaaaaa-0000-4000-8000-000000000001","displayName":"Noor Haddad"},"creationDate":"2026-12-29T09:56:05.785Z","status":"active","isDraft":false,"sourceRefName":"refs/heads/fix/mine","targetRefName":"refs/heads/main","mergeStatus":"conflicts","lastMergeSourceCommit":{"commitId":"6d4b6c46eadcecbf6c66d89762dd66ad096a7e99"},"lastMergeTargetCommit":{"commitId":"139a7612ad5e94a089655368c9f6ed4529376f1d"},"reviewers":[]}');
CREATE TABLE follows (kind TEXT NOT NULL, id INTEGER NOT NULL, PRIMARY KEY (kind, id));
INSERT INTO follows VALUES ('pr', 101);
INSERT INTO follows VALUES ('run', 9005);
INSERT INTO follows VALUES ('run', 9006);
