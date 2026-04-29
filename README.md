# Trash Classifier

A full-stack Next.js 14 web app that classifies waste items into **Trash**, **Recyclable**, or **Compost** using Google's Gemini 1.5 Flash vision model. Upload a video, upload a photo, or use your device camera.

## Features

- **Video tab** — drag/drop or pick a video, extracts 6 evenly-spaced frames via the HTML5 Canvas API, classifies each in parallel, and uses majority voting with a confidence percentage.
- **Photo tab** — drag/drop or pick an image (JPG, PNG, WebP, HEIC) and get an instant result.
- **Camera tab** — live camera feed via `getUserMedia`, snap a photo, classify the snapshot.
- Color-coded result card (red for Trash, blue for Recyclable, green for Compost) with emoji, reason, and a horizontal vote-distribution chart for video.
- Realtime per-frame thumbnail strip with progress bar.
- Tailwind CSS, mobile-friendly layout, automatic dark mode.

## Setup

1. Install dependencies:
   ```bash
   npm install
   ```
2. Create a `.env.local` file in the project root and add your Gemini API key:
   ```bash
   GEMINI_API_KEY=your_key_here
   ```
   Get a key from [Google AI Studio](https://aistudio.google.com/app/apikey).
3. Run the dev server:
   ```bash
   npm run dev
   ```
4. Open [http://localhost:3000](http://localhost:3000).

## How it works

- Frontend (`app/page.tsx`) handles all three input modes and posts each image to the backend as a base64-encoded payload.
- Backend (`app/api/classify/route.ts`) calls Gemini 1.5 Flash with the image and a strict JSON-only prompt, normalizes the result, and returns `{ category, reason }`.
- For video, 6 frames are extracted client-side, classified in parallel, and majority-voted.

## Project structure

```
app/
├── api/
│   └── classify/
│       └── route.ts      ← backend API route
├── globals.css
├── layout.tsx
└── page.tsx              ← main UI (3 tabs)
```

## Scripts

- `npm run dev` — start dev server
- `npm run build` — production build
- `npm run start` — run production server
- `npm run lint` — lint the project

## Notes

- HEIC previews may not render in all browsers; the file is still sent to Gemini for classification.
- Camera access requires HTTPS in production (localhost is exempt during development).
