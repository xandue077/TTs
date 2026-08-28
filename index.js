require("dotenv").config();

const {
  Client,
  GatewayIntentBits,
  SlashCommandBuilder,
  PermissionFlagsBits,
  REST,
  Routes,
  ChannelType
} = require("discord.js");

const {
  joinVoiceChannel,
  createAudioPlayer,
  createAudioResource,
  AudioPlayerStatus,
  VoiceConnectionStatus,
  StreamType,
  entersState
} = require("@discordjs/voice");

const { EdgeTTS } = require("node-edge-tts");
const { spawn } = require("child_process");
const fs = require("fs");
const path = require("path");

const token = process.env.DISCORD_TOKEN;

const http = require("http");

// Render Web Service health endpoint.
// The Discord bot itself still runs through Discord's gateway/voice connection.
const port = Number(process.env.PORT || 10000);
const server = http.createServer((req, res) => {
  res.writeHead(200, { "Content-Type": "text/plain; charset=utf-8" });
  res.end("Discord TTS bot is running.\n");
});

server.listen(port, "0.0.0.0", () => {
  console.log(`HTTP health server listening on port ${port}`);
});


if (!token) {
  console.error("DISCORD_TOKEN is missing from .env");
  process.exit(1);
}

const voices = {
  en: {
    lang: "en-US",
    voice: "en-US-GuyNeural"
  },
  id: {
    lang: "id-ID",
    voice: "id-ID-ArdiNeural"
  },
  fil: {
    lang: "fil-PH",
    voice: "fil-PH-AngeloNeural"
  },
  km: {
    lang: "km-KH",
    voice: "km-KH-PisethNeural"
  }
};

const ttsOptions = {
  rate: "-8%",
  pitch: "-10Hz",
  volume: "default"
};

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildVoiceStates
  ]
});

const guilds = new Map();
const audioDir = path.join(__dirname, "tts_audio");

if (!fs.existsSync(audioDir)) {
  fs.mkdirSync(audioDir, { recursive: true });
}

function getGuildState(guildId) {
  let state = guilds.get(guildId);

  if (!state) {
    state = {
      connection: null,
      player: null,
      voiceChannelId: null,
      textChannelId: null,
      queue: [],
      speaking: false,
      reconnectTimer: null
    };

    guilds.set(guildId, state);
  }

  return state;
}

function cleanText(text) {
  return text
    .replace(/@everyone/gi, "everyone")
    .replace(/@here/gi, "everyone here")
    .replace(/<a?:([a-zA-Z0-9_]+):\d+>/g, "$1")
    .replace(/<[@#&]\d+>/g, "")
    .replace(/\|\|/g, "")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 1000);
}

function detectLanguage(text) {
  if (/[\u1780-\u17ff]/.test(text)) {
    return "km";
  }

  const value = text.toLowerCase();

  const filipino = [
    "ang", "mga", "ako", "ikaw", "siya", "hindi",
    "salamat", "kumusta", "para", "ito", "iyon",
    "tayo", "kami", "kayo", "saan", "bakit"
  ];

  const indonesian = [
    "yang", "dan", "dari", "untuk", "tidak",
    "saya", "aku", "kamu", "ini", "itu",
    "dengan", "sudah", "akan", "terima", "kasih",
    "bagaimana", "kenapa", "bisa"
  ];

  function hasWord(list) {
    return list.some(word =>
      new RegExp(`\\b${word}\\b`, "i").test(value)
    );
  }

  if (hasWord(filipino)) return "fil";
  if (hasWord(indonesian)) return "id";

  return "en";
}

function setupPlayer(state) {
  if (state.player) {
    return state.player;
  }

  state.player = createAudioPlayer();

  state.player.on(AudioPlayerStatus.Idle, () => {
    state.speaking = false;
    playNext(state);
  });

  state.player.on("error", error => {
    console.error("Audio player error:", error);
    state.speaking = false;
    playNext(state);
  });

  return state.player;
}

async function createSpeech(text, language) {
  const voice = voices[language] || voices.en;

  const file = path.join(
    audioDir,
    `speech_${Date.now()}_${Math.random().toString(36).slice(2)}.mp3`
  );

  const tts = new EdgeTTS({
    voice: voice.voice,
    lang: voice.lang,
    outputFormat: "audio-24khz-96kbitrate-mono-mp3",
    rate: ttsOptions.rate,
    pitch: ttsOptions.pitch,
    volume: ttsOptions.volume,
    timeout: 30000
  });

  await tts.ttsPromise(text, file);

  if (!fs.existsSync(file)) {
    throw new Error("TTS audio file was not created");
  }

  return file;
}

function startFfmpeg(file) {
  const ffmpeg = require("ffmpeg-static");

  const process = spawn(ffmpeg, [
    "-hide_banner",
    "-loglevel", "error",
    "-i", file,
    "-f", "s16le",
    "-ar", "48000",
    "-ac", "2",
    "pipe:1"
  ]);

  process.stderr.on("data", data => {
    console.error(data.toString());
  });

  return process;
}

async function playNext(state) {
  if (state.speaking || !state.queue.length) {
    return;
  }

  if (!state.connection || !state.player) {
    return;
  }

  const item = state.queue.shift();

  let file = null;
  let ffmpeg = null;

  try {
    state.speaking = true;

    file = await createSpeech(
      item.text,
      item.language
    );

    ffmpeg = startFfmpeg(file);

    const resource = createAudioResource(
      ffmpeg.stdout,
      { inputType: StreamType.Raw }
    );

    state.player.play(resource);

    state.player.once(
      AudioPlayerStatus.Idle,
      () => {
        try {
          if (ffmpeg && !ffmpeg.killed) {
            ffmpeg.kill();
          }
        } catch {}

        try {
          if (file && fs.existsSync(file)) {
            fs.unlinkSync(file);
          }
        } catch {}
      }
    );
  } catch (error) {
    console.error("TTS playback error:", error);
    state.speaking = false;

    try {
      if (ffmpeg && !ffmpeg.killed) {
        ffmpeg.kill();
      }
    } catch {}

    try {
      if (file && fs.existsSync(file)) {
        fs.unlinkSync(file);
      }
    } catch {}

    setTimeout(() => playNext(state), 1000);
  }
}

function addSpeech(guild, text) {
  const state = getGuildState(guild.id);

  state.queue.push({
    text,
    language: detectLanguage(text)
  });

  playNext(state);
}

async function joinVoice(guild, voiceChannel, textChannel) {
  const state = getGuildState(guild.id);

  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }

  if (state.connection) {
    try {
      state.connection.destroy();
    } catch {}
  }

  state.voiceChannelId = voiceChannel.id;
  state.textChannelId = textChannel.id;

  const connection = joinVoiceChannel({
    channelId: voiceChannel.id,
    guildId: guild.id,
    adapterCreator: guild.voiceAdapterCreator,
    selfDeaf: false,
    selfMute: false
  });

  state.connection = connection;

  await entersState(
    connection,
    VoiceConnectionStatus.Ready,
    30000
  );

  connection.subscribe(
    setupPlayer(state)
  );

  connection.on(
    VoiceConnectionStatus.Disconnected,
    () => {
      if (state.voiceChannelId) {
        reconnect(guild);
      }
    }
  );
}

function reconnect(guild) {
  const state = getGuildState(guild.id);

  if (state.reconnectTimer || !state.voiceChannelId) {
    return;
  }

  state.reconnectTimer = setTimeout(
    async () => {
      state.reconnectTimer = null;

      try {
        const voiceChannel =
          await guild.channels.fetch(
            state.voiceChannelId
          );

        const textChannel =
          await guild.channels.fetch(
            state.textChannelId
          );

        if (
          voiceChannel &&
          textChannel &&
          (
            voiceChannel.type === ChannelType.GuildVoice ||
            voiceChannel.type === ChannelType.GuildStageVoice
          )
        ) {
          await joinVoice(
            guild,
            voiceChannel,
            textChannel
          );
        }
      } catch (error) {
        console.error(
          "Voice reconnect failed:",
          error
        );

        reconnect(guild);
      }
    },
    5000
  );
}

const commands = [
  new SlashCommandBuilder()
    .setName("join")
    .setDescription(
      "Join your current voice channel"
    ),

  new SlashCommandBuilder()
    .setName("leave")
    .setDescription(
      "Leave the voice channel"
    )
].map(command => command.toJSON());

async function registerCommands() {
  const rest = new REST({
    version: "10"
  }).setToken(token);

  await rest.put(
    Routes.applicationCommands(
      client.user.id
    ),
    { body: commands }
  );
}

client.once("clientReady", async () => {
  console.log(`Logged in as ${client.user.tag}`);
  console.log("Waiting for /join");

  try {
    await registerCommands();
    console.log("Slash commands registered");
  } catch (error) {
    console.error(
      "Could not register slash commands:",
      error
    );
  }
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand()) {
    return;
  }

  if (
    interaction.commandName !== "join" &&
    interaction.commandName !== "leave"
  ) {
    return;
  }

  if (!interaction.guild) {
    await interaction.reply({
      content: "Use this command inside a server.",
      ephemeral: true
    });
    return;
  }

  const guild = interaction.guild;
  const state = getGuildState(guild.id);

  if (interaction.commandName === "join") {
    const member =
      await guild.members.fetch(
        interaction.user.id
      );

    const voiceChannel =
      member.voice.channel;

    if (!voiceChannel) {
      await interaction.reply({
        content: "Join a voice channel first.",
        ephemeral: true
      });
      return;
    }

    const permissions =
      voiceChannel.permissionsFor(
        guild.members.me
      );

    if (
      !permissions?.has(
        PermissionFlagsBits.ViewChannel
      ) ||
      !permissions?.has(
        PermissionFlagsBits.Connect
      ) ||
      !permissions?.has(
        PermissionFlagsBits.Speak
      )
    ) {
      await interaction.reply({
        content:
          "I need View Channel, Connect and Speak permissions.",
        ephemeral: true
      });
      return;
    }

    try {
      state.queue.length = 0;

      await joinVoice(
        guild,
        voiceChannel,
        interaction.channel
      );

      await interaction.reply(
        "Joined the voice channel."
      );
    } catch (error) {
      console.error(
        "Join error:",
        error
      );

      await interaction.reply({
        content:
          "I couldn't join that voice channel.",
        ephemeral: true
      });
    }

    return;
  }

  state.queue.length = 0;
  state.speaking = false;
  state.voiceChannelId = null;
  state.textChannelId = null;

  if (state.reconnectTimer) {
    clearTimeout(state.reconnectTimer);
    state.reconnectTimer = null;
  }

  try {
    if (state.player) {
      state.player.stop();
    }
  } catch {}

  try {
    if (state.connection) {
      state.connection.destroy();
    }
  } catch {}

  state.connection = null;

  await interaction.reply(
    "Left the voice channel."
  );
});

client.on("messageCreate", message => {
  if (
    message.author.bot ||
    message.webhookId ||
    !message.guild
  ) {
    return;
  }

  const state =
    getGuildState(message.guild.id);

  if (!state.connection) {
    return;
  }

  if (
    message.channel.id !==
    state.textChannelId
  ) {
    return;
  }

  const text =
    cleanText(message.content);

  if (!text) {
    return;
  }

  addSpeech(
    message.guild,
    text
  );
});

client.on("error", error => {
  console.error(
    "Discord error:",
    error
  );
});

process.on("unhandledRejection", error => {
  console.error(
    "Unhandled rejection:",
    error
  );
});

process.on("uncaughtException", error => {
  console.error(
    "Uncaught exception:",
    error
  );
});

client.login(token);
