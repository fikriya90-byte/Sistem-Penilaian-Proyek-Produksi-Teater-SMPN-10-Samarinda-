import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'path';
import { fileURLToPath } from 'url';
import { GoogleGenAI } from '@google/genai';
import dotenv from 'dotenv';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));

async function startServer() {
  const app = express();
  app.use(express.json({ limit: '15mb' }));

  const ai = new GoogleGenAI({
    apiKey: process.env.GEMINI_API_KEY || '',
    httpOptions: {
      headers: {
        'User-Agent': 'aistudio-build',
      },
    },
  });

  // Health endpoint
  app.get('/api/health', (_, res) => {
    res.json({ ok: true, app: 'SP-PPT Samarinda' });
  });

  // AI Image Generation & Editing Endpoint using gemini-nano-banana-2.1
  app.post('/api/ai/generate-image', async (req, res) => {
    try {
      const { prompt, aspectRatio = '1:1', imageSize = '1K', sourceImageBase64, sourceMimeType } = req.body;
      if (!prompt || typeof prompt !== 'string') {
        return res.status(400).json({ error: 'Prompt deskripsi gambar wajib diisi.' });
      }

      if (!process.env.GEMINI_API_KEY) {
        return res.status(400).json({
          error: 'GEMINI_API_KEY belum diatur di panel Settings > Secrets.',
        });
      }

      const parts: any[] = [];
      if (sourceImageBase64 && sourceMimeType) {
        parts.push({
          inlineData: {
            data: sourceImageBase64,
            mimeType: sourceMimeType,
          },
        });
      }
      parts.push({ text: prompt });

      const response = await ai.models.generateContent({
        model: 'gemini-nano-banana-2.1',
        contents: { parts },
        config: {
          imageConfig: {
            aspectRatio,
            imageSize,
          },
        },
      });

      let imageUrl: string | null = null;
      let textResult: string | null = null;

      const candidates = response.candidates;
      if (candidates && candidates.length > 0) {
        const resParts = candidates[0].content?.parts || [];
        for (const part of resParts) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || 'image/png';
            imageUrl = `data:${mime};base64,${part.inlineData.data}`;
          } else if (part.text) {
            textResult = part.text;
          }
        }
      }

      if (!imageUrl && textResult) {
        return res.json({ text: textResult });
      }

      res.json({ imageUrl, text: textResult });
    } catch (error: any) {
      console.error('Gemini image generation error:', error);
      res.status(500).json({ error: error.message || 'Gagal memproses gambar dengan Gemini AI.' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(path.resolve(__dirname, 'dist')));
    app.get('*', (_, res) => {
      res.sendFile(path.resolve(__dirname, 'dist', 'index.html'));
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`SP-PPT Samarinda server running on http://0.0.0.0:${port}`);
  });
}

startServer();
