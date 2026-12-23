# 🦂 বিচ্ছু ZIP Upload

ফোন থেকে ZIP, ফাইল আর পুরো GitHub repo manage করার আলাদা tool।
Computer বা git command লাগবে না — ZIP বাছুন, preview দেখুন, Upload চাপুন।
গাঢ় নীল-কালো animated UI (code-rain, নীল accent), সবুজ প্রধান বাটন, পুরো বাংলায়, mobile-first।

**Author: 𝕸𝖎𝖑𝖔𝖓 (MD Milon Sarkar) · BD BOT TEAM**

## যা যা করা যায়

- **Login:** GitHub token দিয়ে, একবার বসালেই এই browser-এ save থাকে।
  Internet না থাকলে আগের save করা repo list offline-এ দেখা যায়।
- **Dashboard:** মোট repo, private/public, star, fork হিসাব; language filter;
  repo search, sort (সাম্প্রতিক/নাম/star), পছন্দের repo pin 📌।
- **নতুন repo** বানানো (private/public)।
- **Upload:** ZIP ফাইল, একসাথে অনেক ফাইল/ছবি, অথবা পুরো folder —
  নির্দিষ্ট folder-এ তোলা, উপরের folder flatten, preview (কয়টা উঠবে/বাদ যাবে),
  progress bar, **একটাই commit**, একই ফাইল থাকলে skip, fail হলে আবার চেষ্টা।
- **ফাইল browser:** folder ঘোরা, ফাইল দেখা ও **edit করে save**, ছবি preview,
  ছবি **rotate/crop করে save**, rename/move, একটা বা বাছাই করে অনেক ফাইল
  **এক commit-এ delete** (আগে confirm), নতুন ফাইল/folder বানানো।
- **History:** commit list, কোন commit-এ কোন ফাইল বদলেছে, diff দেখা।
- **Branch:** list, switch, নতুন branch, অন্য branch **merge**, branch delete।
- **আরও:** repo **ZIP download**, **star** দেওয়া/তোলা, **fork**,
  নতুন **issue** খোলা, **collaborator** যোগ করা।
- **PWA:** ফোনের home screen-এ install করা যায়, offline-এ app খোলে।

## কিভাবে চালাবেন

১. Website খুলুন, GitHub token বসিয়ে **Login** করুন।
   - Token বানাতে: GitHub → Settings → Developer settings → Personal access tokens
   - **repo** permission দিন (`.github/workflows/` ফাইল তুলতে চাইলে **workflow**-ও দিন)
২. **Repo বেছে নিন** (search/filter/pin করা যায়), অথবা **নতুন repo** বানান।
৩. **Branch** বেছে নিন।
৪. **📦 Upload** tab-এ ZIP/ফাইল/folder বেছে preview দেখে **Upload** চাপুন।
   বাকি কাজের জন্য **📁 ফাইল / 🕘 History / 🌿 Branch / ⚙️ আরও** tab আছে।

## নিরাপত্তা

- ZIP আপনার **browser-এই** খোলে; token শুধু `api.github.com`-এ যায়,
  অন্য কারো server-এ নয়।
- Token কাউকে দেবেন না, chat/comment-এ লিখবেন না। Logout চাপলে token মুছে যায়।
- `config.json`, `.env`, `account.txt`, cookie/token জাতীয় ফাইল upload-এ
  **default বাদ** থাকে — তুলতে চাইলে আলাদা warning checkbox-এ টিক দিতে হবে।
- `node_modules`, `.git`, `__MACOSX`, `.DS_Store` নিজে নিজে বাদ যায়।
- একই নামের ফাইল বদলে যায়, বাকি ফাইল মোছে না। মাঝপথে fail/cancel হলে
  অর্ধেক commit হয় না। Delete/rename/merge-এর আগে confirm চাওয়া হয়।
- সীমা: একবারে সর্বোচ্চ ২০০০ ফাইল, ফাইলপ্রতি ৯৫MB, মোট ১৫০MB।

## পরে আসবে

- **Connect with GitHub (Authorize) login** — এখন token login-ই প্রধান, কারণ
  বর্তমান OAuth ব্যবস্থা MILON HOSTING-এর domain-এর জন্য বাঁধা। এই site-এর
  নিজের domain ঠিক হলে Authorize login যোগ হবে। ভাঙা বাটন রাখা হয়নি।

## নিজে চালাতে চাইলে (developer)

Static site — কোনো build লাগবে না। GitHub Pages বা Cloudflare Pages-এ
repo connect করলেই live হবে।
Test: `node tests/test.js`
