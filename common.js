// 설정 읽기 + Firebase 연결 (bot.js, backfill.js 가 같이 써요)
require('dotenv').config();
const path = require('path');
const admin = require('firebase-admin');

function need(key) {
    const v = process.env[key];
    if (!v || v.indexOf('여기에') === 0) {
        console.error('[설정 오류] ' + key + ' 값이 비어 있어요. (.env 파일 또는 GitHub Secrets 를 확인해 주세요)');
        process.exit(1);
    }
    return v;
}

const TOKEN = need('DISCORD_TOKEN');
const GUILD_ID = need('GUILD_ID');
const DB_URL = need('FIREBASE_DB_URL');

// 키는 (1) GitHub Secrets 처럼 환경변수에 통째로 넣거나, (2) 내 컴퓨터의 serviceAccountKey.json 파일에서 읽어요.
let key;
if (process.env.FIREBASE_SERVICE_ACCOUNT) {
    try { key = JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT); }
    catch (e) {
        console.error('[설정 오류] FIREBASE_SERVICE_ACCOUNT 가 올바른 JSON 이 아니에요. 키 파일 내용을 처음부터 끝까지 통째로 붙여넣었는지 확인해 주세요.');
        process.exit(1);
    }
} else {
    const keyPath = path.resolve(process.env.GOOGLE_APPLICATION_CREDENTIALS || './serviceAccountKey.json');
    try { key = require(keyPath); }
    catch (e) {
        console.error('[설정 오류] Firebase 키 파일을 찾지 못했어요: ' + keyPath);
        process.exit(1);
    }
}

admin.initializeApp({ credential: admin.credential.cert(key), databaseURL: DB_URL });
const db = admin.database();

module.exports = { admin, db, TOKEN, GUILD_ID };
