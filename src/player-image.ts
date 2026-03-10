import { createCanvas, loadImage, GlobalFonts } from "@napi-rs/canvas";
import type { PlayerState } from "./spotify";

const WIDTH = 800;
const HEIGHT = 400;

/**
 * Render a beautiful music player card as a PNG buffer.
 */
export async function renderPlayerImage(state: PlayerState): Promise<Buffer> {
  const canvas = createCanvas(WIDTH, HEIGHT);
  const ctx = canvas.getContext("2d");

  // ── Background gradient ──
  const bg = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  bg.addColorStop(0, "#1a1a2e");
  bg.addColorStop(0.5, "#2d1b4e");
  bg.addColorStop(1, "#1a1a2e");
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // ── Album art ──
  const artSize = 200;
  const artX = 40;
  const artY = (HEIGHT - artSize) / 2 - 20;

  // Rounded rect clip for album art
  ctx.save();
  roundRect(ctx, artX, artY, artSize, artSize, 16);
  ctx.clip();

  if (state.albumArtUrl) {
    try {
      const img = await loadImage(state.albumArtUrl);
      ctx.drawImage(img, artX, artY, artSize, artSize);
    } catch {
      // Fallback gradient if image fails
      const artGrad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
      artGrad.addColorStop(0, "#6b21a8");
      artGrad.addColorStop(1, "#ec4899");
      ctx.fillStyle = artGrad;
      ctx.fillRect(artX, artY, artSize, artSize);
      ctx.fillStyle = "#ffffff";
      ctx.font = "bold 64px sans-serif";
      ctx.textAlign = "center";
      ctx.textBaseline = "middle";
      ctx.fillText("♪", artX + artSize / 2, artY + artSize / 2);
    }
  } else {
    const artGrad = ctx.createLinearGradient(artX, artY, artX + artSize, artY + artSize);
    artGrad.addColorStop(0, "#6b21a8");
    artGrad.addColorStop(1, "#ec4899");
    ctx.fillStyle = artGrad;
    ctx.fillRect(artX, artY, artSize, artSize);
    ctx.fillStyle = "#ffffff";
    ctx.font = "bold 64px sans-serif";
    ctx.textAlign = "center";
    ctx.textBaseline = "middle";
    ctx.fillText("♪", artX + artSize / 2, artY + artSize / 2);
  }
  ctx.restore();

  // Subtle glow behind album art
  ctx.save();
  ctx.shadowColor = "#a855f7";
  ctx.shadowBlur = 40;
  ctx.strokeStyle = "rgba(168, 85, 247, 0.3)";
  ctx.lineWidth = 2;
  roundRect(ctx, artX, artY, artSize, artSize, 16);
  ctx.stroke();
  ctx.restore();

  // ── Text area ──
  const textX = artX + artSize + 40;
  const textMaxWidth = WIDTH - textX - 40;

  // Track name
  ctx.fillStyle = "#ffffff";
  ctx.font = "bold 28px sans-serif";
  ctx.textAlign = "left";
  ctx.textBaseline = "top";
  const trackName = truncateText(ctx, state.trackName, textMaxWidth);
  ctx.fillText(trackName, textX, artY + 10);

  // Artist
  ctx.fillStyle = "#b0b0b0";
  ctx.font = "20px sans-serif";
  const artists = truncateText(ctx, state.artists, textMaxWidth);
  ctx.fillText(artists, textX, artY + 48);

  // Album + year
  ctx.fillStyle = "#808080";
  ctx.font = "16px sans-serif";
  const albumText = truncateText(ctx, `${state.album}  •  ${state.year}`, textMaxWidth);
  ctx.fillText(albumText, textX, artY + 78);

  // ── Progress bar ──
  const barX = textX;
  const barY = artY + 120;
  const barWidth = textMaxWidth;
  const barHeight = 6;
  const progressFraction = state.durationMs > 0 ? state.progressMs / state.durationMs : 0;

  // Bar track
  ctx.fillStyle = "rgba(255, 255, 255, 0.15)";
  roundRect(ctx, barX, barY, barWidth, barHeight, 3);
  ctx.fill();

  // Bar fill with gradient
  if (progressFraction > 0) {
    const fillWidth = Math.max(6, barWidth * progressFraction);
    const barGrad = ctx.createLinearGradient(barX, barY, barX + fillWidth, barY);
    barGrad.addColorStop(0, "#a855f7");
    barGrad.addColorStop(1, "#ec4899");
    ctx.fillStyle = barGrad;
    roundRect(ctx, barX, barY, fillWidth, barHeight, 3);
    ctx.fill();

    // Dot at end of progress
    ctx.beginPath();
    ctx.arc(barX + fillWidth, barY + barHeight / 2, 8, 0, Math.PI * 2);
    ctx.fillStyle = "#ffffff";
    ctx.fill();
    ctx.beginPath();
    ctx.arc(barX + fillWidth, barY + barHeight / 2, 4, 0, Math.PI * 2);
    const dotGrad = ctx.createLinearGradient(
      barX + fillWidth - 4, barY, barX + fillWidth + 4, barY + barHeight
    );
    dotGrad.addColorStop(0, "#a855f7");
    dotGrad.addColorStop(1, "#ec4899");
    ctx.fillStyle = dotGrad;
    ctx.fill();
  }

  // Time labels
  ctx.fillStyle = "#808080";
  ctx.font = "14px sans-serif";
  ctx.textAlign = "left";
  ctx.fillText(state.progress, barX, barY + 18);
  ctx.textAlign = "right";
  ctx.fillText(state.duration, barX + barWidth, barY + 18);

  // ── Control icons row ──
  const controlY = barY + 55;
  const controlCenterX = barX + barWidth / 2;
  const spacing = 60;

  // Shuffle
  const shuffleColor = state.shuffle ? "#a855f7" : "#808080";
  drawIcon(ctx, "shuffle", controlCenterX - spacing * 2, controlY, shuffleColor);

  // Previous
  drawIcon(ctx, "prev", controlCenterX - spacing, controlY, "#d0d0d0");

  // Play/Pause (big circle)
  drawPlayPauseButton(ctx, controlCenterX, controlY, state.isPlaying);

  // Next
  drawIcon(ctx, "next", controlCenterX + spacing, controlY, "#d0d0d0");

  // Repeat
  const repeatColor = state.repeat !== "off" ? "#a855f7" : "#808080";
  drawIcon(ctx, "repeat", controlCenterX + spacing * 2, controlY, repeatColor);

  return Buffer.from(canvas.toBuffer("image/png"));
}

// ── Drawing helpers ──

function roundRect(
  ctx: any,
  x: number, y: number, w: number, h: number, r: number
) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + w - r, y);
  ctx.arcTo(x + w, y, x + w, y + r, r);
  ctx.lineTo(x + w, y + h - r);
  ctx.arcTo(x + w, y + h, x + w - r, y + h, r);
  ctx.lineTo(x + r, y + h);
  ctx.arcTo(x, y + h, x, y + h - r, r);
  ctx.lineTo(x, y + r);
  ctx.arcTo(x, y, x + r, y, r);
  ctx.closePath();
}

function truncateText(ctx: any, text: string, maxWidth: number): string {
  if (ctx.measureText(text).width <= maxWidth) return text;
  let truncated = text;
  while (truncated.length > 0 && ctx.measureText(truncated + "…").width > maxWidth) {
    truncated = truncated.slice(0, -1);
  }
  return truncated + "…";
}

function drawPlayPauseButton(ctx: any, cx: number, cy: number, isPlaying: boolean) {
  // Gradient circle
  const r = 24;
  const grad = ctx.createLinearGradient(cx - r, cy - r, cx + r, cy + r);
  grad.addColorStop(0, "#c084fc");
  grad.addColorStop(0.5, "#e879f9");
  grad.addColorStop(1, "#818cf8");

  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fillStyle = grad;
  ctx.fill();

  // Icon
  ctx.fillStyle = "#ffffff";
  if (isPlaying) {
    // Pause bars
    ctx.fillRect(cx - 7, cy - 8, 5, 16);
    ctx.fillRect(cx + 2, cy - 8, 5, 16);
  } else {
    // Play triangle
    ctx.beginPath();
    ctx.moveTo(cx - 5, cy - 10);
    ctx.lineTo(cx - 5, cy + 10);
    ctx.lineTo(cx + 10, cy);
    ctx.closePath();
    ctx.fill();
  }
}

function drawIcon(ctx: any, icon: string, cx: number, cy: number, color: string) {
  ctx.fillStyle = color;
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.lineCap = "round";
  ctx.lineJoin = "round";

  const s = 10; // scale

  switch (icon) {
    case "shuffle":
      ctx.beginPath();
      ctx.moveTo(cx - s, cy + s * 0.5);
      ctx.lineTo(cx + s * 0.3, cy - s * 0.5);
      ctx.lineTo(cx + s, cy - s * 0.5);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(cx - s, cy - s * 0.5);
      ctx.lineTo(cx + s * 0.3, cy + s * 0.5);
      ctx.lineTo(cx + s, cy + s * 0.5);
      ctx.stroke();
      // Arrows at end
      drawArrowHead(ctx, cx + s, cy - s * 0.5, 4, 0);
      drawArrowHead(ctx, cx + s, cy + s * 0.5, 4, 0);
      break;

    case "prev":
      ctx.beginPath();
      ctx.moveTo(cx + s * 0.6, cy - s);
      ctx.lineTo(cx - s * 0.4, cy);
      ctx.lineTo(cx + s * 0.6, cy + s);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx - s * 0.7, cy - s, 3, s * 2);
      break;

    case "next":
      ctx.beginPath();
      ctx.moveTo(cx - s * 0.6, cy - s);
      ctx.lineTo(cx + s * 0.4, cy);
      ctx.lineTo(cx - s * 0.6, cy + s);
      ctx.closePath();
      ctx.fill();
      ctx.fillRect(cx + s * 0.5, cy - s, 3, s * 2);
      break;

    case "repeat":
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.8, -Math.PI * 0.8, Math.PI * 0.5, false);
      ctx.stroke();
      drawArrowHead(ctx, cx + s * 0.8 * Math.cos(Math.PI * 0.5), cy + s * 0.8 * Math.sin(Math.PI * 0.5), 4, Math.PI);
      ctx.beginPath();
      ctx.arc(cx, cy, s * 0.8, Math.PI * 0.2, Math.PI * 1.5, false);
      ctx.stroke();
      drawArrowHead(ctx, cx + s * 0.8 * Math.cos(Math.PI * 1.5), cy + s * 0.8 * Math.sin(Math.PI * 1.5), 4, 0);
      break;
  }
}

function drawArrowHead(ctx: any, x: number, y: number, size: number, angle: number) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  ctx.beginPath();
  ctx.moveTo(0, 0);
  ctx.lineTo(-size, -size * 0.6);
  ctx.lineTo(-size, size * 0.6);
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}
