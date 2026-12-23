# FoodBridge – Smart Food Waste Redistribution Platform

FoodBridge connects food donors (restaurants, hotels, hostels, supermarkets, event organizers, and individuals) with NGOs across India to reduce food waste and serve communities in need.

## Tech Stack
- **Frontend:** HTML5, CSS3, Vanilla JavaScript (Responsive)
- **Backend:** Node.js (`v26.13.1`), Express.js
- **Database:** Local MySQL (`mysql2` promise API)
- **Auth & Uploads:** `bcryptjs`, `express-session` (persisted in MySQL), `multer`

---

## Windows Setup & Run Instructions

### 1. Start Local MySQL
Start your local MySQL server (WAMP `wampmysqld64`, XAMPP MySQL, or MySQL Server 8.0) on `127.0.0.1:3306`.

### 2. Configure `.env`
Copy `.env.example` to `.env` and update your MySQL settings if needed:
```env
PORT=3000
NODE_ENV=development
DB_HOST=127.0.0.1
DB_PORT=3306
DB_USER=root
DB_PASSWORD=
DB_NAME=foodbridge_db
SESSION_SECRET=replace_with_a_long_random_secret
```

### 3. Install Dependencies
```powershell
npm.cmd install
```

### 4. Create Database & Tables (`foodbridge_db`)
Run the schema initialization script (or open `schema.sql` in MySQL Workbench and execute it):
```powershell
npm.cmd run init-db
```

### 5. Create Your Admin Account (Securely via CLI)
Set `ADMIN_EMAIL`, `ADMIN_NAME`, and `ADMIN_PASSWORD` in `.env` (or pass them in environment), then run:
```powershell
npm.cmd run seed-admin
```
*(Admin credentials are never hardcoded in the frontend.)*

### 6. Start the Application
```powershell
npm.cmd start
```
Open your browser and visit: **http://localhost:3000**

---

## Optional Demo Data
If you want sample records for a classroom demo, you may optionally run `seed_demo.sql` in MySQL Workbench. Otherwise, the dashboards start cleanly with real live MySQL records only.
