// 새로 들어온 학생을 "학생증" 이미지로 환영하기
//   npm run welcome : 서버에 새로 들어온 학생을 찾아서, 환영 채널에 학생증 이미지 + 환영 메시지를 올려요.
//  - 약 30분마다 확인해요. (GitHub Actions) → 최대 30분 늦게 환영해요.
//  - 학년은 서버의 "1학년 / 2학년 / 3학년" 역할로 정해요.
//    들어오자마자는 아직 학년을 안 골랐을 수 있어서, 역할이 생길 때까지 기다려요. (WELCOME_WAIT_MIN, 기본 90분)
//    그래도 없으면 "신입생"으로 만들어요.
//  - 같은 사람을 두 번 환영하지 않도록 표시를 남겨요. (welcomed/<디스코드ID>)
//  - 처음 실행하면 "지금까지 들어온 사람"은 환영하지 않고, 그 이후에 들어온 사람부터 환영해요. (stats/meta/welcomeStart)
//  - 환경변수: WELCOME_CHANNEL_ID(필수) · SITE_URL(선택) · WELCOME_WAIT_MIN(선택)
//  - 이미지 크기: 기본 0.7배(약 490×308). 환경변수 WELCOME_SCALE 로 조절해요. (1~1.2 더 크고 선명하게)
//  - 디자인: 기본은 클래식 핑크 학생증. 발로란트 요원증으로 바꾸려면 환경변수 WELCOME_DESIGN=agent
//  - 미리보기: npm run welcome -- --preview   (내 컴퓨터에 welcome-preview.png 를 만들어요. 디스코드엔 안 올려요)
//  - 테스트 발송: npm run welcome -- --user 디코아이디   (그 사람을 지금 바로 환영 채널에 올려요)
const path = require('path');
const { Client, GatewayIntentBits, Events, AttachmentBuilder } = require('discord.js');
const { createCanvas, loadImage, GlobalFonts } = require('@napi-rs/canvas');

const fs = require('fs');
// 글꼴: 레포에 넣어 둔 assets/font-*.otf 의 한글 글꼴을 우선 써요. (Render 같은 서버에는 한글 글꼴이 없어서)
//       없으면 서버에 설치된 'Noto Sans CJK KR' 을 써요. (GitHub Actions 는 apt 로 설치)
let FONT = process.env.WELCOME_FONT || 'Noto Sans CJK KR';
try {
    const fb = path.join(__dirname, 'assets', 'font-bold.otf'), fr = path.join(__dirname, 'assets', 'font-regular.otf'), fm = path.join(__dirname, 'assets', 'font-medium.otf');
    if (fs.existsSync(fb) && fs.existsSync(fr)) {
        GlobalFonts.registerFromPath(fb, 'CHGSans'); GlobalFonts.registerFromPath(fr, 'CHGSans');
        if (fs.existsSync(fm)) GlobalFonts.registerFromPath(fm, 'CHGSans'); // 있으면 500(중간) 굵기도 써요
        FONT = 'CHGSans';
    }
} catch (e) { console.log('번들 글꼴을 못 불러왔어요: ' + (e.message || e)); }
const LOGO = path.join(__dirname, 'assets', 'HRH.png');
const W = 700, H = 440, S = parseFloat(process.env.WELCOME_SCALE || '0.7') || 0.7; // 이미지 크기 배율 (기본 0.7배 = 약 490×308, 디스코드에서 작게 보여요). 더 크게/선명하게: 1~1.2

function cleanName(s, fallback) {
    // 이모지/특수 그림문자는 글꼴에 없으면 네모로 나와서 빼요
    const t = String(s || '').replace(/[\p{Extended_Pictographic}️‍]/gu, '').replace(/\s+/g, ' ').trim();
    return t || fallback;
}
function spaced(ctx, text, x, y, sp, align) {
    const chars = Array.from(text);
    const widths = chars.map(c => ctx.measureText(c).width);
    const total = widths.reduce((a, b) => a + b, 0) + sp * (chars.length - 1);
    let cx = align === 'center' ? x - total / 2 : x;
    chars.forEach((c, i) => { ctx.fillText(c, cx, y); cx += widths[i] + sp; });
}
function cover(ctx, img, x, y, w, h) {
    const r = Math.max(w / img.width, h / img.height), sw = w / r, sh = h / r;
    ctx.drawImage(img, (img.width - sw) / 2, (img.height - sh) / 2, sw, sh, x, y, w, h);
}
function rr(ctx, x, y, w, h, r) {
    ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r);
    ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath();
}

// info: { name, handle, no, rank, joined, avatar(Buffer|null) }
async function renderAgent(info) {
    const cv = createCanvas(W * S, H * S), ctx = cv.getContext('2d');
    ctx.scale(S, S);
    const ink = '#0f1923', red = '#ff4655', paper = '#ece8e1', gray = '#8b978f';

    ctx.save(); rr(ctx, 0, 0, W, H, 24); ctx.clip();
    ctx.fillStyle = ink; ctx.fillRect(0, 0, W, H);
    ctx.fillStyle = red; ctx.beginPath(); ctx.moveTo(426, 0); ctx.lineTo(W, 0); ctx.lineTo(W, H); ctx.lineTo(334, H); ctx.closePath(); ctx.fill();

    // 프로필 사진
    const ax = 434, ay = 60, aw = 230, ah = 320;
    ctx.fillStyle = ink; ctx.fillRect(ax, ay, aw, ah);
    ctx.save(); ctx.beginPath(); ctx.rect(ax + 5, ay + 5, aw - 10, ah - 10); ctx.clip();
    if (info.avatar) { try { cover(ctx, await loadImage(info.avatar), ax + 5, ay + 5, aw - 10, ah - 10); } catch (e) { ctx.fillStyle = '#ffd0e0'; ctx.fillRect(ax, ay, aw, ah); } }
    else { ctx.fillStyle = '#ffd0e0'; ctx.fillRect(ax, ay, aw, ah); }
    ctx.restore();

    // 오른쪽 세로 글자
    ctx.save(); ctx.translate(686, 220); ctx.rotate(Math.PI / 2); ctx.fillStyle = ink; ctx.font = `900 14px "${FONT}"`; ctx.textBaseline = 'alphabetic';
    spaced(ctx, 'CHEONGRA', 0, 0, 6, 'center'); ctx.restore();

    ctx.textBaseline = 'alphabetic';
    ctx.fillStyle = red; ctx.font = `900 15px "${FONT}"`; spaced(ctx, 'STUDENT SELECT', 34, 42, 6);

    // 이름 (길면 줄여서 맞춰요)
    ctx.fillStyle = paper;
    let fs = 84; const maxW = 330;
    ctx.font = `900 ${fs}px "${FONT}"`;
    let nm = info.name;
    while (ctx.measureText(nm).width > maxW && fs > 40) { fs -= 2; ctx.font = `900 ${fs}px "${FONT}"`; }
    while (ctx.measureText(nm).width > maxW && nm.length > 2) { nm = nm.slice(0, -2) + '…'; }
    ctx.fillText(nm, 32, 128);

    ctx.fillStyle = red; ctx.font = `800 20px "${FONT}"`;
    let hd = '@' + info.handle.toUpperCase(); if (hd.length > 17) hd = hd.slice(0, 16) + '…';
    spaced(ctx, hd, 38, 176, 2);

    // 로고 + 학교 이름
    try {
        const logo = await loadImage(LOGO);
        ctx.fillStyle = '#fff'; rr(ctx, 36, 210, 38, 38, 6); ctx.fill();
        ctx.save(); rr(ctx, 38, 212, 34, 34, 4); ctx.clip(); ctx.drawImage(logo, 38, 212, 34, 34); ctx.restore();
    } catch (e) { /* 로고가 없어도 계속 */ }
    ctx.fillStyle = paper; ctx.font = `700 13px "${FONT}"`; spaced(ctx, "CHEONGRA GIRLS' HIGH SCHOOL", 84, 234, 2);

    // 정보
    const rows = [['NO.', info.no], ['RANK', info.rank], ['JOINED', info.joined]];
    rows.forEach((r, i) => {
        const y = 334 + i * 33;
        ctx.fillStyle = gray; ctx.font = `700 17px "${FONT}"`; spaced(ctx, r[0], 36, y, 1);
        ctx.fillStyle = paper; ctx.font = `500 17px "${FONT}"`; ctx.fillText(r[1], 126, y);
    });
    ctx.restore();
    return cv.encode('png');
}

// 클래식 핑크 학생증 (기본)
async function renderPink(info) {
    const cv = createCanvas(W * S, H * S), ctx = cv.getContext('2d');
    ctx.scale(S, S);
    const ink = '#3d2c3a', pk = '#ff6b9d', pk2 = '#ffb6cf';
    ctx.save(); rr(ctx, 0, 0, W, H, 24); ctx.clip();
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, W, H);
    const g = ctx.createLinearGradient(0, 0, W, 0); g.addColorStop(0, '#ff8fb5'); g.addColorStop(1, pk2);
    ctx.fillStyle = g; ctx.fillRect(0, 0, W, 92);
    ctx.textBaseline = 'alphabetic';
    // 로고 + 학교 이름
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(59, 46, 29, 0, Math.PI * 2); ctx.fill();
    try { const logo = await loadImage(LOGO); ctx.save(); ctx.beginPath(); ctx.arc(59, 46, 26, 0, Math.PI * 2); ctx.clip(); ctx.drawImage(logo, 33, 20, 52, 52); ctx.restore(); } catch (e) { /* 로고가 없어도 계속 */ }
    ctx.fillStyle = 'rgba(255,255,255,.92)'; ctx.font = `500 12px "${FONT}"`; spaced(ctx, 'STUDENT ID CARD', 104, 36, 3);
    ctx.fillStyle = '#fff'; ctx.font = `500 26px "${FONT}"`; ctx.fillText('청라여자고등학교', 104, 68);
    // 사진
    ctx.fillStyle = pk2; rr(ctx, 34, 122, 188, 188, 10); ctx.fill();
    ctx.save(); rr(ctx, 38, 126, 180, 180, 7); ctx.clip();
    if (info.avatar) { try { cover(ctx, await loadImage(info.avatar), 38, 126, 180, 180); } catch (e) { ctx.fillStyle = '#ffd0e0'; ctx.fillRect(38, 126, 180, 180); } }
    else { ctx.fillStyle = '#ffd0e0'; ctx.fillRect(38, 126, 180, 180); }
    ctx.restore();
    // 이름
    ctx.fillStyle = ink; let fs = 52, nm = info.name; const maxW = 306;
    ctx.font = `700 ${fs}px "${FONT}"`;
    while (ctx.measureText(nm).width > maxW && fs > 30) { fs -= 2; ctx.font = `700 ${fs}px "${FONT}"`; }
    while (ctx.measureText(nm).width > maxW && nm.length > 2) { nm = nm.slice(0, -2) + '…'; }
    ctx.fillText(nm, 250, 166);
    ctx.fillStyle = pk; ctx.font = `500 17px "${FONT}"`;
    let hd = '@' + info.handle; if (hd.length > 22) hd = hd.slice(0, 21) + '…';
    ctx.fillText(hd, 252, 200);
    [['학번', info.no], ['학년', info.rank], ['입학일', info.joined]].forEach((r, i) => {
        const y = 246 + i * 33;
        ctx.fillStyle = pk; ctx.font = `500 17px "${FONT}"`; ctx.fillText(r[0], 252, y);
        ctx.fillStyle = ink; ctx.font = `500 17px "${FONT}"`; ctx.fillText(r[1], 336, y);
    });
    // 입학 승인 도장
    ctx.save(); ctx.translate(624, 164); ctx.rotate(12 * Math.PI / 180);
    ctx.strokeStyle = pk; ctx.lineWidth = 3; ctx.beginPath(); ctx.arc(0, 0, 40, 0, Math.PI * 2); ctx.stroke();
    ctx.fillStyle = pk; ctx.font = `500 14px "${FONT}"`; ctx.textAlign = 'center'; ctx.fillText('입학', 0, -3); ctx.fillText('승인', 0, 14); ctx.restore();
    // 바코드
    ctx.fillStyle = ink;
    for (let x = 34; x < 666; x += 10) { ctx.fillRect(x, 390, 2, 30); ctx.fillRect(x + 5, 390, 1, 30); }
    ctx.restore();
    return cv.encode('png');
}

async function renderCard(info) { return (process.env.WELCOME_DESIGN === 'agent') ? renderAgent(info) : renderPink(info); }

const kstDate = ms => { const d = new Date(ms + 32400000); return d.getUTCFullYear() + '.' + String(d.getUTCMonth() + 1).padStart(2, '0') + '.' + String(d.getUTCDate()).padStart(2, '0'); };
function gradeOf(member) {
    let g = null;
    member.roles.cache.forEach(r => { const m = /([1-3])\s*(?:학년|학\s*년|grade)/i.exec(String(r.name).normalize('NFKC')); if (m && (!g || Number(m[1]) > g)) g = Number(m[1]); });
    return g;
}

async function buildInfo(member, order, old) {
    let avatar = null;
    try { const res = await fetch(member.displayAvatarURL({ extension: 'png', size: 512, forceStatic: true })); avatar = Buffer.from(await res.arrayBuffer()); } catch (e) { console.log('  ⚠️ 프로필 사진을 못 가져왔어요: ' + (e.message || e)); }
    console.log('  역할 목록(' + member.user.username + '): ' + (member.roles.cache.map(r => r.name).join(', ') || '없음'));
    const g = gradeOf(member), joinedAt = member.joinedTimestamp || Date.now();
    const year = new Date(joinedAt + 32400000).getUTCFullYear();
    return {
        name: cleanName(member.displayName, cleanName(member.user.username, '신입생')),
        handle: cleanName(member.user.username, 'student').replace(/\s/g, ''),
        no: year + '-' + String(order).padStart(4, '0'),
        rank: g ? g + '학년' : (old ? '재학생' : '신입생'),
        joined: kstDate(joinedAt), avatar: avatar, grade: g
    };
}

async function post(channel, member, info, siteUrl, old, rejoin) {
    const png = await renderCard(info);
    const file = new AttachmentBuilder(png, { name: 'student-id.png' });
    const msg = rejoin ? '🌸 <@' + member.id + '> 님, 다시 돌아온 걸 환영해요! 학생증을 새로 발급했어요 🪪' : old ? '🪪 <@' + member.id + '> 님의 **학생증**이 발급됐어요!' : '🌸 <@' + member.id + '> 님, **청라여자고등학교**에 입학한 걸 환영해요!\n학생증이 발급됐어요 🪪';
    await channel.send({ content: msg, files: [file], allowedMentions: { users: [member.id] } });
}

async function run({ db, guild, siteUrl, now, channelId, waitMin, useCache }) {
    now = now || Date.now();
    waitMin = waitMin == null ? 90 : waitMin;
    const meta = (await db.ref('stats/meta').once('value')).val() || {};
    if (typeof meta.welcomeStart !== 'number') {
        await db.ref('stats/meta').update({ welcomeStart: now });
        console.log('환영 기준 시각을 처음 저장했어요. 지금부터 들어오는 사람부터 환영해요. (이미 있는 학생은 환영하지 않아요)');
        return { welcomed: 0 };
    }
    if (!channelId) { console.log('WELCOME_CHANNEL_ID 가 비어 있어서 환영을 건너뛰어요.'); return { welcomed: 0 }; }
    const channel = await guild.channels.fetch(channelId).catch(() => null);
    if (!channel || !channel.isTextBased()) { console.error('[오류] 환영 채널을 찾을 수 없어요. WELCOME_CHANNEL_ID 를 확인해 주세요.'); return { welcomed: 0 }; }

    const members = useCache ? guild.members.cache : await guild.members.fetch();
    const humans = Array.from(members.values()).filter(m => !m.user.bot).sort((a, b) => (a.joinedTimestamp || 0) - (b.joinedTimestamp || 0));
    const welcomed = (await db.ref('welcomed').once('value')).val() || {};
    // 기존 학생도 학생증을 받게 하려면 WELCOME_BACKFILL=1 (한 번에 너무 많이 올라가지 않게 WELCOME_MAX_PER_RUN 명씩, 기본 20명)
    const backfill = process.env.WELCOME_BACKFILL === '1';
    const maxOld = parseInt(process.env.WELCOME_MAX_PER_RUN || '20', 10);
    let count = 0, oldCount = 0;
    for (let i = 0; i < humans.length; i++) {
        const m = humans[i];
        if (!m.joinedTimestamp) continue;
        // 이미 환영한 사람이라도, 그 뒤에 서버를 나갔다가 다시 들어왔으면(입장 시각이 환영한 시각보다 나중) 다시 발급해요.
        const rec = welcomed[m.id];
        if (rec && !(typeof rec.t === 'number' && m.joinedTimestamp > rec.t)) continue;
        const rejoin = !!rec;
        const old = !rejoin && m.joinedTimestamp < meta.welcomeStart;
        if (old && !backfill) continue;
        if (old && oldCount >= maxOld) { console.log('  … 기존 학생은 다음 확인 때 이어서 발급해요.'); break; }
        const g = gradeOf(m);
        if (!old && !g && now - m.joinedTimestamp < waitMin * 60000) { console.log('  ⏳ ' + m.user.username + ' : 학년 선택을 기다리는 중'); continue; }
        try {
            const info = await buildInfo(m, i + 1, old || rejoin);
            if (rejoin && rec.n) info.no = rec.n; // 학번은 처음 받은 번호를 그대로 써요
            await post(channel, m, info, siteUrl, old, rejoin);
            if (old) { oldCount++; await new Promise(r => setTimeout(r, 2500)); }
            await db.ref('welcomed/' + m.id).set({ t: now, n: info.no, r: info.rank });
            count++; console.log('  🌸 ' + (rejoin ? '재입장 환영: ' : '환영: ') + m.user.username + ' (' + info.no + ', ' + info.rank + ')');
        } catch (e) { console.log('  ⚠️ 환영 실패(' + m.user.username + '): ' + (e.message || e)); }
    }
    console.log('✅ 환영 ' + count + '명');
    return { welcomed: count };
}

module.exports = { run, renderCard, renderAgent, renderPink, gradeOf };

if (require.main === module) {
    (async () => {
        const args = process.argv.slice(2);
        const { db, TOKEN, GUILD_ID } = require('./common');
        const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });
        try { await client.login(TOKEN); }
        catch (e) {
            if (/disallowed intents/i.test(String(e.message))) { console.error('[오류] 디스코드 개발자 포털 > Bot > "Server Members Intent" 를 켜 주세요.'); process.exit(1); }
            throw e;
        }
        await new Promise(r => client.once(Events.ClientReady, r));
        const guild = client.guilds.cache.get(GUILD_ID);
        if (!guild) { console.error('[오류] 봇이 이 서버에 없어요. GUILD_ID 와 봇 초대를 확인해 주세요.'); process.exit(1); }
        const siteUrl = process.env.SITE_URL || '', channelId = process.env.WELCOME_CHANNEL_ID || '';
        const ui = args.indexOf('--user'), preview = args.indexOf('--preview') >= 0;
        if (ui >= 0 || preview) {
            const members = await guild.members.fetch();
            const humans = Array.from(members.values()).filter(m => !m.user.bot).sort((a, b) => (a.joinedTimestamp || 0) - (b.joinedTimestamp || 0));
            const want = ui >= 0 ? String(args[ui + 1] || '').toLowerCase() : '';
            const idx = want ? humans.findIndex(m => m.user.username.toLowerCase() === want) : 0;
            if (idx < 0) { console.error('[오류] 서버에서 그 디코 아이디를 못 찾았어요: ' + want); process.exit(1); }
            const m = humans[idx], info = await buildInfo(m, idx + 1);
            if (preview) { require('fs').writeFileSync('welcome-preview.png', await renderCard(info)); console.log('welcome-preview.png 를 만들었어요.'); }
            else {
                const ch = await guild.channels.fetch(channelId).catch(() => null);
                if (!ch) { console.error('[오류] WELCOME_CHANNEL_ID 를 확인해 주세요.'); process.exit(1); }
                await post(ch, m, info, siteUrl); console.log('테스트로 올렸어요: ' + m.user.username);
            }
            process.exit(0);
        }
        await run({ db, guild, siteUrl, channelId, waitMin: process.env.WELCOME_WAIT_MIN ? parseInt(process.env.WELCOME_WAIT_MIN, 10) : 90 });
        process.exit(0);
    })().catch(e => { console.error(e); process.exit(1); });
}
