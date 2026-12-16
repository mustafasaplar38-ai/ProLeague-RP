const {
  Client,
  GatewayIntentBits,
  EmbedBuilder,
  ActionRowBuilder,
  StringSelectMenuBuilder,
  ButtonBuilder,
  ButtonStyle,
  ChannelType,
  PermissionsBitField,
} = require("discord.js");

const client = new Client({
  intents: [
    GatewayIntentBits.Guilds,
    GatewayIntentBits.GuildMessages,
    GatewayIntentBits.MessageContent,
    GatewayIntentBits.GuildMembers,
  ],
});

// ==========================================
// SUNUCU AYARLARI (KENDİ SUNUCUNA GÖRE DÜZENLE)
// ==========================================
const AYARLAR = {
  prefix: ".",
  sunucuAdi: "Sunucu Adın",
  ticketBaslik: "Destek Merkezi",
  ticketAciklama:
    "Destek sistemine hoş geldiniz!\nDestek talebi (ticket) oluşturmak için aşağıdaki kategorilerden birini seçiniz.\n\n• **Genel** — Genel sorular ve yardım\n• **Ödeme & Satın Alma** — Ödeme, bakiye ve ürün işlemleri",
  ticketGorselUrl: "https://i.imgur.com/example.png", // Kendi banner/logo linkin
  ticketKategoriId: "", // Açılan ticket kanallarının gireceği kategori ID (boş kalırsa kategorisiz açılır)
  yetkiliRolId: "", // Ticket'ı görebilecek ve üstlenebilecek yetkili rol ID
  // .k komutunda açılan "Kullanıcının rolünü seç..." menüsü için roller:
  kayitRolleri: [
    { label: "Üye", description: "Standart üye rolü", value: "UYE_ROL_ID" },
    { label: "VIP", description: "VIP üye rolü", value: "VIP_ROL_ID" },
  ],
};

// Aktif üstlenmeleri tutan hafıza (kanalId -> yetkiliId)
const ustlenilenTicketlar = new Map();
// .k komutunda bekleyen kayıt işlemleri (mesajId -> { targetId, newNick })
const bekleyenKayitlar = new Map();

client.once("ready", () => {
  console.log(`${client.user.tag} olarak 7/24 aktif!`);
});

// ==========================================
// KOMUTLAR (.ticketpanel ve .k)
// ==========================================
client.on("messageCreate", async (message) => {
  if (message.author.bot || !message.guild) return;

  // Ticket panelini kurma komutu: .ticketpanel
  if (message.content === `${AYARLAR.prefix}ticketpanel`) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.Administrator)) {
      return message.reply("Bu komutu sadece yöneticiler kullanabilir.");
    }

    const embed = new EmbedBuilder()
      .setColor("#2b2d31")
      .setTitle(AYARLAR.ticketBaslik)
      .setDescription(AYARLAR.ticketAciklama)
      .setImage(AYARLAR.ticketGorselUrl)
      .setFooter({ text: AYARLAR.sunucuAdi });

    const menu = new StringSelectMenuBuilder()
      .setCustomId("ticket_kategori_sec")
      .setPlaceholder("Lütfen destek kategorisi seçin...")
      .addOptions([
        {
          label: "Genel",
          description: "Genel destek ve sorular için",
          value: "genel",
        },
        {
          label: "Ödeme & Satın Alma",
          description: "Ödeme, sipariş ve satın alma işlemleri için",
          value: "odeme_satin_alma",
        },
      ]);

    const row = new ActionRowBuilder().addComponents(menu);
    await message.channel.send({ embeds: [embed], components: [row] });
  }

  // Kayıt komutu: .k @kullanıcı Yeni İsim
  if (message.content.startsWith(`${AYARLAR.prefix}k `)) {
    if (!message.member.permissions.has(PermissionsBitField.Flags.ManageNicknames)) {
      return message.reply("Bu komutu kullanmak için yetkin yok.");
    }

    const target = message.mentions.members.first();
    if (!target) {
      return message.reply("Kullanım: `.k @kullanıcı Yeni İsim`");
    }

    const args = message.content.slice(`${AYARLAR.prefix}k`.length).trim().split(/\s+/);
    args.shift();
    const yeniIsim = args.join(" ").trim();

    if (!yeniIsim) {
      return message.reply("Lütfen kullanıcı için yeni bir isim gir. Örnek: `.k @kullanıcı S.Yalçın`");
    }

    try {
      await target.setNickname(yeniIsim);
    } catch {
      return message.reply("Kullanıcının ismini değiştiremedim (rol sıram yetmiyor olabilir).");
    }

    const embed = new EmbedBuilder()
      .setColor("#2b2d31")
      .setAuthor({
        name: `${target.user.username} • ${yeniIsim}`,
        iconURL: target.displayAvatarURL(),
      })
      .setDescription(
        `Kullanıcının ismi **${yeniIsim}** Olarak Değiştirilecek!\nAşağıdan Kullanıcının Ne Olacağını Seçiniz.`
      )
      .setThumbnail(message.guild.iconURL() || null)
      .setFooter({ text: AYARLAR.sunucuAdi });

    const rolMenu = new StringSelectMenuBuilder()
      .setCustomId("kayit_rol_sec")
      .setPlaceholder("Kullanıcının rolünü seç...")
      .addOptions(AYARLAR.kayitRolleri);

    const row = new ActionRowBuilder().addComponents(rolMenu);
    const sent = await message.reply({ embeds: [embed], components: [row] });

    bekleyenKayitlar.set(sent.id, {
      targetId: target.id,
      newNick: yeniIsim,
    });
  }
});

// ==========================================
// MENÜ VE BUTON ETKİLEŞİMLERİ
// ==========================================
client.on("interactionCreate", async (interaction) => {
  // 1. Ticket Kategori Seçimi
  if (interaction.isStringSelectMenu() && interaction.customId === "ticket_kategori_sec") {
    const secim = interaction.values[0];
    const kategoriAdi = secim === "genel" ? "Genel" : "Ödeme & Satın Alma";
    const kanalAdi = `ticket-${secim === "genel" ? "genel" : "odeme"}-${interaction.user.username}`
      .toLowerCase()
      .replace(/[^a-z0-9-_]/g, "");

    const mevcutKanal = interaction.guild.channels.cache.find(
      (c) => c.name === kanalAdi && c.type === ChannelType.GuildText
    );
    if (mevcutKanal) {
      return interaction.reply({
        content: `Zaten açık bir talebin var: ${mevcutKanal}`,
        ephemeral: true,
      });
    }

    const kanal = await interaction.guild.channels.create({
      name: kanalAdi,
      type: ChannelType.GuildText,
      parent: AYARLAR.ticketKategoriId || null,
      permissionOverwrites: [
        {
          id: interaction.guild.id,
          deny: [PermissionsBitField.Flags.ViewChannel],
        },
        {
          id: interaction.user.id,
          allow: [
            PermissionsBitField.Flags.ViewChannel,
            PermissionsBitField.Flags.SendMessages,
            PermissionsBitField.Flags.ReadMessageHistory,
          ],
        },
        ...(AYARLAR.yetkiliRolId
          ? [
              {
                id: AYARLAR.yetkiliRolId,
                allow: [
                  PermissionsBitField.Flags.ViewChannel,
                  PermissionsBitField.Flags.SendMessages,
                  PermissionsBitField.Flags.ReadMessageHistory,
                ],
              },
            ]
          : []),
      ],
    });

    const ticketEmbed = new EmbedBuilder()
      .setColor("#2b2d31")
      .setTitle(`${AYARLAR.sunucuAdi} • ${kategoriAdi}`)
      .setDescription(
        `Merhaba ${interaction.user}, **${kategoriAdi}** kategorisinde destek talebin açıldı.\nYetkililer en kısa sürede seninle ilgilenecek.`
      )
      .setThumbnail(interaction.guild.iconURL() || null);

    const butonlar = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ticket_ustlen")
        .setLabel("Üstlen")
        .setStyle(ButtonStyle.Success),
      new ButtonBuilder()
        .setCustomId("ticket_kapat")
        .setLabel("Talebi Kapat")
        .setStyle(ButtonStyle.Danger)
    );

    await kanal.send({
      content: `${interaction.user}${AYARLAR.yetkiliRolId ? ` <@&${AYARLAR.yetkiliRolId}>` : ""}`,
      embeds: [ticketEmbed],
      components: [butonlar],
    });

    await interaction.update({ components: interaction.message.components });
    await interaction.followUp({
      content: `Destek talebin oluşturuldu: ${kanal}`,
      ephemeral: true,
    });
  }

  // 2. Ticket Üstlenme (Sadece 1 yetkili üstlenebilir)
  if (interaction.isButton() && interaction.customId === "ticket_ustlen") {
    if (AYARLAR.yetkiliRolId && !interaction.member.roles.cache.has(AYARLAR.yetkiliRolId)) {
      return interaction.reply({
        content: "Bu talebi yalnızca yetkililer üstlenebilir.",
        ephemeral: true,
      });
    }

    const mevcutUstlenen = ustlenilenTicketlar.get(interaction.channel.id);
    if (mevcutUstlenen) {
      return interaction.reply({
        content: `Bu ticket zaten <@${mevcutUstlenen}> tarafından üstlenildi! Başka bir yetkili üstlenemez.`,
        ephemeral: true,
      });
    }

    ustlenilenTicketlar.set(interaction.channel.id, interaction.user.id);

    const guncelButonlar = new ActionRowBuilder().addComponents(
      new ButtonBuilder()
        .setCustomId("ticket_ustlen")
        .setLabel(`Üstlenildi (${interaction.user.username})`)
        .setStyle(ButtonStyle.Secondary)
        .setDisabled(true),
      new ButtonBuilder()
        .setCustomId("ticket_kapat")
        .setLabel("Talebi Kapat")
        .setStyle(ButtonStyle.Danger)
    );

    await interaction.message.edit({ components: [guncelButonlar] });
    await interaction.reply({
      content: `Bu destek talebi ${interaction.user} tarafından üstlenildi.`,
    });
  }

  // 3. Ticket Kapatma
  if (interaction.isButton() && interaction.customId === "ticket_kapat") {
    await interaction.reply({ content: "Talep 3 saniye içinde kapatılıyor..." });
    ustlenilenTicketlar.delete(interaction.channel.id);
    setTimeout(() => {
      interaction.channel.delete().catch(() => {});
    }, 3000);
  }

  // 4. .k Komutu Rol Seçimi
  if (interaction.isStringSelectMenu() && interaction.customId === "kayit_rol_sec") {
    const kayitVerisi = bekleyenKayitlar.get(interaction.message.id);
    if (!kayitVerisi) {
      return interaction.reply({
        content: "Bu kayıt menüsünün süresi dolmuş.",
        ephemeral: true,
      });
    }

    const secilenRolId = interaction.values[0];
    const member = await interaction.guild.members.fetch(kayitVerisi.targetId).catch(() => null);
    if (!member) {
      return interaction.reply({ content: "Kullanıcı sunucuda bulunamadı.", ephemeral: true });
    }

    await member.roles.add(secilenRolId);

    const onayEmbed = EmbedBuilder.from(interaction.message.embeds[0])
      .setColor("Green")
      .setDescription(
        `Kullanıcının ismi **${kayitVerisi.newNick}** olarak ayarlandı ve <@&${secilenRolId}> rolü verildi.`
      );

    await interaction.update({ embeds: [onayEmbed], components: [] });
    bekleyenKayitlar.delete(interaction.message.id);
  }
});

client.login(process.env.DISCORD_TOKEN);
