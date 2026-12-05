# Jini English Speaking Studio - GitHub & Cloudflare 무료 배포 가이드

선생님께서 이미 가지고 계신 **GitHub**와 **Cloudflare(Pages + D1 + R2)** 계정만으로 별도 서버 비용 없이 배포하는 순서입니다.

---

## 1단계: GitHub에 코드 올리기
1. GitHub 로그인 후 오른쪽 위 `+` 버튼 → **New repository** 클릭
2. Repository 이름에 `jini-speaking-studio` 입력 후 **Create repository** 클릭
3. 이 프로젝트의 모든 파일(`functions`, `src`, `schema.sql`, `package.json` 등)을 해당 저장소에 업로드(또는 Push)합니다.

---

## 2단계: Cloudflare D1 (데이터베이스) 만들기
1. [Cloudflare 대시보드](https://dash.cloudflare.com) 로그인
2. 왼쪽 메뉴 **Storage & Databases** → **D1 SQL Database** 클릭
3. **Create** 버튼 클릭 → Database 이름에 `jini-studio-db` 입력 → **Create**
4. 생성된 `jini-studio-db` 화면에서 상단 **Console** 탭 클릭
5. 이 프로젝트의 `schema.sql` 파일 내용을 전부 복사해 붙여넣고 **Execute** 클릭

---

## 3단계: Cloudflare R2 (오디오 저장소) 만들기
1. Cloudflare 왼쪽 메뉴 **R2 Object Storage** 클릭 (처음 이용 시 무료 플랜 활성화 화면이 나올 수 있으며, 카드 등록이 안내되더라도 무료 한도 내에서는 비용이 청구되지 않습니다)
2. **Create bucket** 클릭 → Bucket 이름에 `jini-studio-audio` 입력 → **Create bucket**

---

## 4단계: Cloudflare Pages로 웹사이트 배포하기
1. Cloudflare 왼쪽 메뉴 **Workers & Pages** → **Create** → **Pages** 탭 → **Connect to Git** 클릭
2. GitHub 계정 연결 후 `jini-speaking-studio` 저장소 선택 → **Begin setup**
3. 빌드 설정(Build settings)을 아래와 같이 입력:
   - **Framework preset**: `Vite`
   - **Build command**: `npm run build`
   - **Build output directory**: `dist`
4. **Save and Deploy** 클릭 (1~2분 후 배포 완료)

---

## 5단계: D1 & R2 연결 + 선생님 비밀번호 설정하기 (가장 중요!)
배포가 완료된 프로젝트 페이지에서 **Settings** 탭을 누르고 순서대로 연결합니다.

1. **Settings → Bindings (또는 Functions → Bindings)** 메뉴로 이동:
   - **Add → D1 database** 선택
     - Variable name: `DB` (반드시 대문자 `DB`)
     - D1 database: `jini-studio-db` 선택 → **Save**
   - **Add → R2 bucket** 선택
     - Variable name: `AUDIO_BUCKET` (반드시 대문자 `AUDIO_BUCKET`)
     - R2 bucket: `jini-studio-audio` 선택 → **Save**
2. **Settings → Variables and Secrets** 메뉴로 이동:
   - **Add** 클릭 → Type을 **Secret**으로 선택
   - Variable name: `ADMIN_PASSWORD`
   - Value: 선생님이 사용할 관리자 비밀번호 입력 → **Save**
3. 상단 **Deployments** 탭으로 이동 → 최신 배포 오른쪽 `...` 메뉴 → **Retry deployment** 클릭!

이제 발급된 `https://jini-speaking-studio.pages.dev` 주소를 학생들에게 공유하면 바로 사용할 수 있습니다!
