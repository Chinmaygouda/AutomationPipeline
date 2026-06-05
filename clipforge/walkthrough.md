# ClipForge Setup & Running Guide

This guide outlines how to run, configure, and verify both the frontend and backend services of ClipForge.

---

## 🚀 How to Run the Application

### 1. Backend (FastAPI, Redis, Celery Worker, Flower)
The backend runs in Docker containers to manage dependencies like Whisper and FFmpeg cleanly.

*   **Start the backend services:**
    ```powershell
    docker-compose up -d
    ```
*   **Stop the backend services:**
    ```powershell
    docker-compose down
    ```
*   **View real-time backend logs:**
    ```powershell
    docker-compose logs -f
    ```

### 2. Frontend (Next.js)
The frontend runs locally on your host machine.

*   **Install dependencies** (first time only):
    ```powershell
    cd frontend
    npm install
    ```
*   **Start the development server:**
    ```powershell
    npm run dev
    ```
    *The frontend will be accessible at http://localhost:3000.*

---

## 🛠️ Manual Dependencies to Install

1.  **Docker Desktop** (Windows): Required to host the backend containers. Must be running.
2.  **Node.js (v18+)**: Required to run the Next.js frontend development server locally.
3.  **Ollama (Local AI)**: Used for scoring clip moments.
    *   Download and run Ollama on your host machine.
    *   Pull the configured models (default: `qwen2.5:7b`):
        ```powershell
        ollama pull qwen2.5:7b
        ```

---

## 🔑 Credentials and Environment Variables

All settings are configured in the `.env` file in the project root.

### YouTube OAuth Setup
To publish clips directly to YouTube Shorts, you must configure a Google Cloud Developer project:

1.  Go to the [Google Cloud Console](https://console.cloud.google.com/).
2.  Create a new project and enable the **YouTube Data API v3**.
3.  Configure the **OAuth consent screen** (set User Type to **External**, add your Google account as a **Test User**).
4.  Go to **Credentials** -> **Create Credentials** -> **OAuth client ID**.
5.  Select **Web application** (or Desktop app) as application type.
6.  Add Authorized Redirect URIs:
    *   `http://localhost:8080`
    *   `http://localhost`
7.  Copy your **Client ID** and **Client Secret** into your `.env` file:
    ```env
    YOUTUBE_CLIENT_ID="your_client_id_here"
    YOUTUBE_CLIENT_SECRET="your_client_secret_here"
    ```

---

## 🔍 What to Verify to Ensure Everything Works

| Target | URL / Command | Expected Behavior |
| :--- | :--- | :--- |
| **Backend API** | http://localhost:8000/docs | Shows the FastAPI Swagger Interactive Documentation page. |
| **Celery Worker** | `docker-compose ps` | `clipforge_worker` and `clipforge_backend` should display status `Up`. |
| **Flower Dashboard** | http://localhost:5555 | Opens the Celery task dashboard; should list `1` active worker. |
| **Frontend Web App** | http://localhost:3000 | Shows the ClipForge welcome page with stats and drag-drop upload. |
| **Ollama Service** | Open terminal and type `ollama list` | Lists `qwen2.5:7b` as an active/installed local model. |
