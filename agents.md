# Shooting Star Moments (Wishfall / Durality) — Agent Memory & Prompt History (`agents.md`)

> **MANDATORY INSTRUCTION FOR ALL AGENTS**:
> Read and analyze this file before making any changes to the codebase.
> Never delete, break, or overwrite past features when implementing new user requests.
> Whenever a new prompt is received from the user, append it chronologically below with implementation details.

---

## Full Chronological User Prompt History

### Prompt 1
**User Prompt:**
```
i am making shooting star project first i only need UI of this web with full night glow and shooting stars. every shooting start must contain the heading of the wish made by some user when another user open the shooting start allow the user to react and open the start to read it.
the speed of the star must be slower so that user have time to open the website. 
UI :-
in the right below side there should be a message type block where user type the wish. in the top left corner there is I'D of the user . In the I'D of the user , i contain the stars opened and reacted option and in second option there is made wish block which are made by the current user.
```
**Implementation:**
- Created initial night-sky UI (`Shooting_Star/index.html`, `style.css`, `app.js`) with twinkling starfield, nebula glow, slow shooting stars carrying wish headings, hover-to-pause, click-to-open & react modal, bottom-right wish composer, and top-left User ID panel (`Stars Opened & Reacted` and `My Made Wishes`).

---

### Prompt 2
**User Prompt:**
```
run on localhost
```
**Implementation:**
- Started local HTTP server on `http://localhost:8080`.

---

### Prompt 3
**User Prompt:**
```
the stars should not move in only one direction it stars should go in every direction , diganoly or horizontally or vertically.
```
**Implementation:**
- Added multi-directional star trajectories (horizontal, vertical, diagonal) with dynamic `--tail-angle` rotation.

---

### Prompt 4
**User Prompt:**
```
the stars should only go diagonally from up to down. 
and starts are feeling more like a bulb than a glowing shooting star.
```
**Implementation:**
- Restricted `getRandomTrajectory()` to downward-only diagonal trajectories (Top-Left → Bottom-Right and Top-Right → Bottom-Left).
- Replaced round core with a `7px` pinpoint 4-point starflare (`::before` / `::after` cross-rays) and a `220px` tapered meteor streak tail (`clip-path: polygon(0 50%, 100% 0%, 100% 100%)`).

---

### Prompt 5
**User Prompt:**
```
i have given u durality folder , in this , the UI of login page should be like that in which remove the make wish block and in the middle left site there should be the login option , where user will put username, pass. when user click login then the text/message which is shown in the middle will go upward of the webpage in the animation. 
u need to change the start animation from the index file of this durality folder and put your index file star animation.
```
**Implementation (`Shooting_Star/DURALITY/`):**
- Added middle-left `.login-panel` (`#loginUsername`, `#loginPassword`) and hid the composer before login.
- Added `.welcome.move-upward` animation on login.
- Replaced `DURALITY`'s star animation with the pinpoint starflare + tapered meteor tail + downward diagonal trajectory animation.

---

### Prompt 6
**User Prompt:**
```
the message after the login is still big , make it small in size. and after login give the message type block. 
when user open the box/wish made by the user it show wish made by cloudnine , it is not a wish so remove that line. and remove the wishes made title and replace it with "moments"
```
**Implementation:**
- Scaled `.welcome.move-upward` down to `scale(0.52)` at `top: 78px`.
- Revealed `#composerPanel` in the bottom-right after login.
- Removed `"A wish from ..."` (`#modalAuthor`) from `#wishModal`.
- Replaced `"Wishes made"` / `"Make a wish"` wording with `"Moments"`.

---

### Prompt 7
**User Prompt:**
```
when opening the star , it show "a message from sky" at the place of it there should the registered user name who send the star. 
then make a block in the below which contain the search option , in search option any user can search any user and see how many user follow that user and the moments that user shared. 
then in the same line add chats option when a user send the request to chat with other user , when other user accept the request so in the chats option both user can chat.
```
**Implementation:**
- Replaced `"A MESSAGE FROM THE SKY"` with `#modalSenderName` showing the registered sender's username.
- Added `#bottomDock` with **🔍 Search** and **💬 Chats** on the same line after login.
- Added `#searchModal` (search users, view follower counts & shared moments, follow, send chat request) and `#chatsModal` (accept/decline incoming requests and live messaging once accepted).

---

### Prompt 8
**User Prompt:**
```
when i search a user , i am unable to open that user profile. the profile should be clickable and should open so that other users can see the moments that user posted and who other users follow that users. 
same profile function should be given to current user , function of following and followers .
```
**Implementation:**
- Added `#userProfileModal` (`openUserProfile()`) triggered by clicking any searched user's name or **View Profile**, showing **Moments**, **Followers**, and **Following** tabs (with clickable follower/following usernames).
- Added **Followers** and **Following** counters (`#myFollowersBtn`, `#myFollowingBtn`) and full profile trigger (`#myProfileOpenBtn`) to the current user's top-left `#profilePanel`.

---

### Prompt 9
**User Prompt:**
```
when user open the start the above shown profile should be also clickable so user not have to go to search again and again to open the user profile.
```
**Implementation:**
- Made `#modalSenderName` inside `#wishModal` a clickable pill button (`.modal-sender-btn`) that closes the modal and opens that sender's `#userProfileModal`.

---

### Prompt 10
**User Prompt:**
```
add another option of "replay sky" which will replay the sky of past 24 hr.
```
**Implementation:**
- Added `#replaySkyBtn` (**✦ Replay sky**) in `.topbar` to filter and replay all moments created in the past 24 hours chronologically.

---

### Prompt 11
**User Prompt:**
```
now i want to make backend . it should be able to manage at least 1k users. 
in users i don't need bot users now , users will login through login page and they will be registered on database . 
so they can chat and make their profiles more beautiful. 
in frontend allow user to upload DP (profile image) and add description or other more info about themselves. for that make edit profile option to user.
```
**Implementation:**
- Built `DURALITY/server.py` (`ThreadingHTTPServer` + SQLite in `WAL` mode + indexes, PBKDF2-SHA256 password hashing, `wishfall.db` with zero bot users) running on `http://localhost:8090`.
- Added `#editProfileModal` with **DP image upload** (auto-cropped/resized to `240×240` JPEG), **Tagline**, **Bio / Description**, **Location**, and **Interests**, plus **✏️ Edit Profile** buttons in `#profilePanel` and `#userProfileModal`.

---

### Prompt 12
**User Prompt:**
```
when the user upload the moment allow user to upload image and video in moments , video should be of max 10 seconds.
when other user check the moment of image/video moment then the image/video should show in left side and the text should show in left side .
```
**Implementation:**
- Added `media_type` and `media_data` columns to `moments` table in `server.py`.
- Added `#momentMediaInput` (`image/*,video/*`) in `#composerPanel` with image resizing and strict `<= 10.0s` video duration validation.
- Updated `#wishModalCard.has-media` to a two-column split layout with media on the left (`#modalMediaCol`) and left-aligned text/reactions on the right.

---

### Prompt 13
**User Prompt:**
```
the moment given by a user should repeat in sky max 10 times in 24 hrs. 
when so many users upload the stars and the sky can't handle them at the same time so make some delays of moment showing and reduce the repeat of the moment to 2 times in 24 hr. 
also give user the moments on the interest of the past stars opened by that user.
```
**Implementation:**
- Added 24-hour per-moment repeat tracking (`SKY_PLAY_KEY`) capped at **10 repeats/24h** normally, automatically dropping to **2 repeats/24h** with longer spawn delays (`10.5s–14s`) and `MAX_ACTIVE_STARS_ON_SCREEN = 6` when `>= 15` moments are in the sky.
- Added `/api/moments/recommended` in `server.py` and the **✨ For You (Interests)** tab in `index.html` / `script.js` to recommend moments based on keywords from past opened/reacted stars and user interests.

---

### Prompt 14
**User Prompt:**
```
make a agents.md file and put all my given prompts that i used for this project in that file.
```
**Implementation:**
- Created `Shooting_Star/DURALITY/agents.md` recording all prompts 1–14 and architectural invariants.

---

### Prompt 15
**User Prompt:**
```
edit the name "wishfall" which is at top left corner to "Shooting Stars Moment"
```
**Implementation:**
- Updated top-left `.brand` label, `aria-label`, and `<title>` in `DURALITY/index.html` to **Shooting Stars Moment**.

---

### Prompt 16
**User Prompt:**
```
convert server.py into vercel-ready api/+cloud DB
```
**Implementation:**
- Created `api/index.py` (Vercel Python serverless `BaseHTTPRequestHandler` named `handler`) supporting **Cloud PostgreSQL** (`DATABASE_URL` / `POSTGRES_URL` via `psycopg2-binary`) with automatic local SQLite (`wishfall.db`) fallback.
- Created `vercel.json` (rewriting `/api/(.*)` to `/api/index.py`) and `requirements.txt` (`psycopg2-binary==2.9.10`).
- Created `.gitignore` excluding `*.db`, `__pycache__/`, and `.env`.
