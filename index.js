import TelegramBot from "node-telegram-bot-api";
import axios from "axios";
import dotenv from "dotenv";
dotenv.config();

const BOT_TOKEN = process.env.BOT_TOKEN;
const TMDB_KEY = process.env.TMDB_API_KEY;
const COUNTRY = process.env.COUNTRY || "IN"; // default country for providers

if (!BOT_TOKEN || !TMDB_KEY) {
  console.error("Missing BOT_TOKEN or TMDB_API_KEY in .env");
  process.exit(1);
}

const bot = new TelegramBot(BOT_TOKEN, { polling: true });
const TMDB_BASE = "https://api.themoviedb.org/3";

function tmdbImage(path, size = "w500") {
  return path ? `https://image.tmdb.org/t/p/${size}${path}` : null;
}

async function searchMovies(query) {
  const url = `${TMDB_BASE}/search/movie`;
  const res = await axios.get(url, {
    params: { api_key: TMDB_KEY, query, include_adult: false, language: "en-US" }
  });
  return res.data.results || [];
}

async function getMovieDetails(movieId) {
  const url = `${TMDB_BASE}/movie/${movieId}`;
  const res = await axios.get(url, { params: { api_key: TMDB_KEY, language: "en-US" } });
  return res.data;
}

async function getWatchProviders(movieId) {
  const url = `${TMDB_BASE}/movie/${movieId}/watch/providers`;
  const res = await axios.get(url, { params: { api_key: TMDB_KEY } });
  return res.data.results || {};
}

async function getVideos(movieId) {
  const url = `${TMDB_BASE}/movie/${movieId}/videos`;
  const res = await axios.get(url, { params: { api_key: TMDB_KEY, language: "en-US" } });
  return res.data.results || [];
}

function prettyMovieLine(movie) {
  const title = movie.title || movie.name || "Unknown";
  const year = movie.release_date ? ` (${movie.release_date.slice(0,4)})` : "";
  const rating = movie.vote_average ? ` ⭐ ${movie.vote_average.toFixed(1)}` : "";
  return `${title}${year}${rating}`;
}

bot.onText(/\/start/, (msg) => {
  bot.sendMessage(msg.chat.id, "Send a movie name and I'll search official streaming providers and show details (movies only).");
});

bot.onText(/\/help/, (msg) => {
  bot.sendMessage(msg.chat.id, "Send a movie title to search. Use /country XX to change country (2-letter code).");
});

bot.onText(/\/country (.+)/i, (msg, match) => {
  const code = match[1].trim().toUpperCase();
  process.env.COUNTRY = code;
  bot.sendMessage(msg.chat.id, `Country set to ${code}. Provider lookups will use this country code.`);
});

// Main search: any message (except commands)
bot.on("message", async (msg) => {
  const chatId = msg.chat.id;
  const text = msg.text && msg.text.trim();
  if (!text) return;
  if (text.startsWith("/")) return; // ignore other commands

  try {
    await bot.sendChatAction(chatId, "typing");
    const results = await searchMovies(text);
    if (!results.length) {
      return bot.sendMessage(chatId, `No movies found for "${text}". Try another name or add more words.`);
    }

    // show top 5 results
    const top = results.slice(0, 5);
    const options = {
      reply_markup: {
        inline_keyboard: top.map(m => [
          { text: prettyMovieLine(m), callback_data: `movie_${m.id}` }
        ])
      },
      disable_web_page_preview: true
    };

    bot.sendMessage(chatId, `Found ${results.length} results. Tap one for details:`, options);
  } catch (err) {
    console.error(err);
    bot.sendMessage(chatId, "Sorry, error searching TMDB.");
  }
});

// callbacks for inline buttons
bot.on("callback_query", async (qc) => {
  const data = qc.data;
  const chatId = qc.message.chat.id;
  const msgId = qc.message.message_id;

  if (!data) return bot.answerCallbackQuery(qc.id);

  if (data.startsWith("movie_")) {
    const movieId = data.split("_")[1];
    try {
      await bot.answerCallbackQuery(qc.id);
      const details = await getMovieDetails(movieId);
      const providers = await getWatchProviders(movieId);
      const videos = await getVideos(movieId);

      const title = `${details.title || details.name} ${details.release_date ? "(" + details.release_date.slice(0,4) + ")" : ""}`;
      const runtime = details.runtime ? `${details.runtime} min` : "N/A";
      const genres = (details.genres || []).map(g => g.name).join(", ") || "N/A";
      const vote = details.vote_average ? `${details.vote_average.toFixed(1)}/10` : "N/A";
      const overview = details.overview || "No summary available.";

      // provider info for selected country
      const country = (process.env.COUNTRY || COUNTRY).toUpperCase();
      const providerInfo = providers[country] || {};
      const flatrate = providerInfo.flatrate || [];
      const rent = providerInfo.rent || [];
      const buy = providerInfo.buy || [];

      let providerText = "";
      if (flatrate.length) providerText += `\nAvailable on (subscription): ${flatrate.map(p => p.provider_name).join(", ")}`;
      if (rent.length) providerText += `\nAvailable to rent: ${rent.map(p => p.provider_name).join(", ")}`;
      if (buy.length) providerText += `\nAvailable to buy: ${buy.map(p => p.provider_name).join(", ")}`;
      if (!providerText) providerText = `\nNo provider data for ${country}. Try /country XX to change country.`;

      const tmdbUrl = `https://www.themoviedb.org/movie/${details.id}`;
      const ytTrailer = (videos.find(v => v.site === "YouTube" && v.type.toLowerCase().includes("trailer")) || videos[0]);
      const trailerUrl = ytTrailer ? `https://www.youtube.com/watch?v=${ytTrailer.key}` : null;
      const image = tmdbImage(details.poster_path, "w500");

      const text = `*${title}*\n${genres} • ${runtime} • ${vote}\n\n${overview}\n${providerText}\n\n[Open on TMDB](${tmdbUrl})${trailerUrl ? ` • [Trailer](${trailerUrl})` : ""}`;

      const buttons = [
        [{ text: "Open on TMDB", url: tmdbUrl }],
      ];
      if (trailerUrl) buttons[0].push({ text: "Trailer (YouTube)", url: trailerUrl });

      // send as photo if poster exists
      if (image) {
        await bot.sendPhoto(chatId, image, {
          caption: text,
          parse_mode: "Markdown",
          reply_markup: { inline_keyboard: buttons }
        });
      } else {
        await bot.sendMessage(chatId, text, {
          parse_mode: "Markdown",
          reply_markup: { inline_keyboard: buttons }
        });
      }
    } catch (err) {
      console.error(err);
      bot.sendMessage(chatId, "Error fetching movie details.");
    }
  }

  // ack any other callbacks
  bot.answerCallbackQuery(qc.id).catch(()=>{});
});
