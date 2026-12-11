# Skills de los agentes de HQ

Copia fija de los skills que usan los agentes. `src/lib/agents/skills.ts` decide cuáles ve cada rol y la página **Equipo** muestra si están todos.
Cada skill conserva la licencia MIT de su repositorio (`_licencias/`). Para actualizar uno: reemplazar su carpeta, revisar el diff (sobre todo scripts y llamadas a APIs) y anotar aquí el commit.

| Skills | Origen | Commit |
|---|---|---|
| content-ops, social-post-carousel, manychat-ig-lead-magnet, monday-reel-ideas, shortform-production, hook-steal-engine, video-caption-generator, seo-ops | https://github.com/ericosiu/ai-marketing-skills | d1c239e (2026-12-06) |
| social-media-manager, social-content, social-media-analyzer, brand-guidelines, content-strategy, copywriting, local-seo-manager, paid-ads, ad-creative, page-cro, video-content-strategist, support-ops, customer-success-manager | https://github.com/alirezarezvani/claude-skills | 40b19f3 (2026-12-03) |
| seo-audit, seo-local, seo-page | https://github.com/AgriciDaniel/claude-seo | b209a09 (2026-12-01) |

## Revisión de seguridad (2026-12-09)

Ningún skill guarda credenciales ni se instala solo. Los que salen a internet lo hacen solo si se les da la clave:

| Skill | Sale a | Variable |
|---|---|---|
| content-ops | API de Anthropic; descarga videos con yt-dlp y corta con ffmpeg | `ANTHROPIC_API_KEY` |
| shortform-production | API de Metricool (solo https) | `METRICOOL_API_TOKEN` |
| video-caption-generator | API de Anthropic; Whisper local | `ANTHROPIC_API_KEY` |
| seo-ops | API de Ahrefs | `AHREFS_TOKEN` |
| page-cro | Descarga la página que se audita | — |
| hook-steal-engine | ffmpeg/ffprobe local | — |

Los agentes no reciben claves de HQ, de productos ni de cobros (AGENTS.md, regla 5). Publicar, mandar mails masivos o gastar en anuncios pasa por una aprobación del dueño.
