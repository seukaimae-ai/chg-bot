name: notify
# 웹사이트 알림(듀오 신청 · 새 공지)을 디스코드 DM 으로 보내요. 약 30분마다 확인해요.
on:
  schedule:
    - cron: '*/30 * * * *'
  workflow_dispatch:
concurrency:
  group: notify
  cancel-in-progress: false
jobs:
  notify:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
      - run: npm ci || npm install
      - name: 한글 글꼴 설치 (학생증 이미지용)
        run: sudo apt-get install -y fonts-noto-cjk
      - run: npm run notify
        env:
          DISCORD_TOKEN: ${{ secrets.DISCORD_TOKEN }}
          GUILD_ID: ${{ secrets.GUILD_ID }}
          FIREBASE_SERVICE_ACCOUNT: ${{ secrets.FIREBASE_SERVICE_ACCOUNT }}
          FIREBASE_DB_URL: https://cheongra-girls--high-school-default-rtdb.asia-southeast1.firebasedatabase.app
          SITE_URL: ''
      - run: npm run welcome
        env:
          DISCORD_TOKEN: ${{ secrets.DISCORD_TOKEN }}
          GUILD_ID: ${{ secrets.GUILD_ID }}
          FIREBASE_SERVICE_ACCOUNT: ${{ secrets.FIREBASE_SERVICE_ACCOUNT }}
          FIREBASE_DB_URL: https://cheongra-girls--high-school-default-rtdb.asia-southeast1.firebasedatabase.app
          SITE_URL: https://cheongra-girls-high-school.vercel.app
          WELCOME_CHANNEL_ID: ${{ secrets.WELCOME_CHANNEL_ID }}
