require('./settings');

const fs = require('fs');
const chalk = require('chalk');
const PhoneNumber = require('awesome-phonenumber');
const {
    handleMessages,
    handleGroupParticipantUpdate,
    handleStatus
} = require('./main');

const {
    smsg
} = require('./lib/myfunc');

const {
    default: makeWASocket,
    useMultiFileAuthState,
    DisconnectReason,
    fetchLatestBaileysVersion,
    jidDecode,
    jidNormalizedUser,
    makeCacheableSignalKeyStore,
    delay
} = require('@whiskeysockets/baileys');

const NodeCache = require('node-cache');
const pino = require('pino');
const readline = require('readline');
const {
    rmSync
} = require('fs');

const store = require('./lib/lightweight_store');

store.readFromFile();

const settings = require('./settings');

setInterval(() => {
    store.writeToFile();
}, settings.storeWriteInterval || 10000);

setInterval(() => {
    if (global.gc) {
        global.gc();
        console.log('🧹 Garbage collection completed');
    }
}, 60000);

setInterval(() => {
    const ram = process.memoryUsage().rss / 1024 / 1024;

    if (ram > 400) {
        console.log('⚠️ RAM too high (>400MB), restarting bot...');
        process.exit(1);
    }
}, 30000);


// ===============================
// BUNNY PRIME X SETTINGS
// ===============================

let phoneNumber = '8801760591972';

global.botname = 'ʙᴜɴɴʏ ᴩʀɪᴍᴇ x';
global.themeemoji = '•';
global.ownername = 'ᴛᴏxɪᴄ ᴩᴀʀᴠᴇᴢ';
global.ownerNumber = '8801760591972';
global.prefix = 'x';


// ===============================
// PAIRING SETTINGS
// ===============================

const pairingCode =
    !!phoneNumber ||
    process.argv.includes('--pairing-code');

const useMobile =
    process.argv.includes('--mobile');

const rl = process.stdin.isTTY
    ? readline.createInterface({
        input: process.stdin,
        output: process.stdout
    })
    : null;

const question = (text) => {
    return rl
        ? new Promise(resolve => rl.question(text, resolve))
        : Promise.resolve(settings.ownerNumber || phoneNumber);
};


// ===============================
// START BOT
// ===============================

async function startBunnyPrimeX() {

    try {

        const {
            version
        } = await fetchLatestBaileysVersion();

        const {
            state,
            saveCreds
        } = await useMultiFileAuthState('./session');

        const msgRetryCounterCache = new NodeCache();

        const sock = makeWASocket({

            version,

            logger: pino({
                level: 'silent'
            }),

            printQRInTerminal: !pairingCode,

            browser: [
                'Ubuntu',
                'Chrome',
                '20.0.04'
            ],

            auth: {
                creds: state.creds,
                keys: makeCacheableSignalKeyStore(
                    state.keys,
                    pino({
                        level: 'fatal'
                    }).child({
                        level: 'fatal'
                    })
                )
            },

            markOnlineOnConnect: true,

            generateHighQualityLinkPreview: true,

            syncFullHistory: false,

            getMessage: async (key) => {

                const jid = jidNormalizedUser(
                    key.remoteJid
                );

                const message =
                    await store.loadMessage(
                        jid,
                        key.id
                    );

                return message?.message || '';
            },

            msgRetryCounterCache,

            defaultQueryTimeoutMs: 60000,

            connectTimeoutMs: 60000,

            keepAliveIntervalMs: 10000
        });


        // ===============================
        // SAVE CREDENTIALS
        // ===============================

        sock.ev.on(
            'creds.update',
            saveCreds
        );

        store.bind(sock.ev);


        // ===============================
        // MESSAGE HANDLER
        // ===============================

        sock.ev.on(
            'messages.upsert',
            async (update) => {

                try {

                    const message =
                        update.messages[0];

                    if (!message?.message)
                        return;

                    if (
                        message.message
                            .ephemeralMessage
                    ) {
                        message.message =
                            message.message
                                .ephemeralMessage
                                .message;
                    }

                    if (
                        message.key &&
                        message.key.remoteJid ===
                        'status@broadcast'
                    ) {
                        await handleStatus(
                            sock,
                            update
                        );
                        return;
                    }

                    if (
                        !sock.public &&
                        !message.key.fromMe &&
                        update.type === 'notify'
                    ) {

                        const isGroup =
                            message.key
                                ?.remoteJid
                                ?.endsWith('@g.us');

                        if (!isGroup)
                            return;
                    }

                    if (
                        message.key?.id
                            ?.startsWith('BAE5') &&
                        message.key.id.length === 16
                    ) {
                        return;
                    }

                    try {

                        await handleMessages(
                            sock,
                            update,
                            true
                        );

                    } catch (error) {

                        console.error(
                            'Error in handleMessages:',
                            error
                        );

                        if (
                            message.key?.remoteJid
                        ) {

                            await sock.sendMessage(
                                message.key.remoteJid,
                                {
                                    text:
                                        '❌ An error occurred while processing your message.'
                                }
                            ).catch(
                                console.error
                            );
                        }
                    }

                } catch (error) {

                    console.error(
                        'Error in messages.upsert:',
                        error
                    );
                }
            }
        );


        // ===============================
        // JID DECODER
        // ===============================

        sock.decodeJid = (jid) => {

            if (!jid)
                return jid;

            if (/:\\d+@/gi.test(jid)) {

                const decoded =
                    jidDecode(jid) || {};

                return decoded.user &&
                    decoded.server
                    ? `${decoded.user}@${decoded.server}`
                    : jid;

            }

            return jid;
        };


        // ===============================
        // CONTACT UPDATE
        // ===============================

        sock.ev.on(
            'contacts.update',
            updates => {

                for (const contact of updates) {

                    const id =
                        sock.decodeJid(
                            contact.id
                        );

                    if (
                        store &&
                        store.contacts
                    ) {

                        store.contacts[id] = {
                            id,
                            name: contact.notify
                        };
                    }
                }
            }
        );


        // ===============================
        // GET NAME
        // ===============================

        sock.getName = (
            jid,
            withoutContact = false
        ) => {

            const id =
                sock.decodeJid(jid);

            withoutContact =
                sock.withoutContact ||
                withoutContact;

            let contact;

            if (
                id.endsWith('@g.us')
            ) {

                return new Promise(
                    async resolve => {

                        contact =
                            store.contacts[id] ||
                            {};

                        if (
                            !contact.name &&
                            !contact.subject
                        ) {

                            try {
                                contact =
                                    await sock.groupMetadata(
                                        id
                                    );
                            } catch {
                                contact = {};
                            }
                        }

                        resolve(
                            contact.name ||
                            contact.subject ||
                            id
                        );
                    }
                );
            }

            contact =
                id === '0@s.whatsapp.net'
                    ? {
                        id,
                        name: 'WhatsApp'
                    }
                    : id ===
                        sock.decodeJid(
                            sock.user?.id
                        )
                        ? sock.user
                        : store.contacts[id] ||
                          {};

            return (
                withoutContact
                    ? ''
                    : contact.name
            ) ||
                contact.subject ||
                contact.verifiedName ||
                PhoneNumber(
                    '+' +
                    id.replace(
                        '@s.whatsapp.net',
                        ''
                    )
                ).getNumber(
                    'international'
                );
        };


        // ===============================
        // PUBLIC MODE
        // ===============================

        sock.public = true;

        sock.serializeM = (
            message
        ) => smsg(
            sock,
            message,
            store
        );


        // ===============================
        // PAIRING CODE
        // ===============================

        if (
            pairingCode &&
            !state.creds.registered
        ) {

            if (useMobile) {

                throw new Error(
                    'Cannot use pairing code with mobile api'
                );
            }

            let number;

            if (global.phoneNumber) {

                number =
                    global.phoneNumber;

            } else {

                number = await question(
                    chalk.bgBlack(
                        chalk.greenBright(
                            'Enter your WhatsApp number 😍\n' +
                            'Format: 8801XXXXXXXXX\n' +
                            '(without + or spaces): '
                        )
                    )
                );
            }

            number =
                number.replace(
                    /[^0-9]/g,
                    ''
                );

            const awesomePhoneNumber =
                require(
                    'awesome-phonenumber'
                );

            if (
                !awesomePhoneNumber(
                    '+' + number
                ).isValid()
            ) {

                console.log(
                    chalk.red(
                        'Invalid phone number.'
                    )
                );

                process.exit(1);
            }

            setTimeout(
                async () => {

                    try {

                        let code =
                            await sock.requestPairingCode(
                                number
                            );

                        code =
                            code
                                ?.match(
                                    /.{1,4}/g
                                )
                                ?.join('-') ||
                            code;

                        console.log(
                            chalk.black(
                                chalk.bgGreen(
                                    'Your Pairing Code: '
                                )
                            ),
                            chalk.black(
                                chalk.white(
                                    code
                                )
                            )
                        );

                        console.log(
                            chalk.yellow(
                                '\nOpen WhatsApp → Settings → Linked Devices → Link a Device → Enter the code.'
                            )
                        );

                    } catch (error) {

                        console.error(
                            'Error requesting pairing code:',
                            error
                        );

                        console.log(
                            chalk.red(
                                'Failed to get pairing code. Check your phone number and try again.'
                            )
                        );
                    }

                },
                3000
            );
        }


        // ===============================
        // CONNECTION UPDATE
        // ===============================

        sock.ev.on(
            'connection.update',
            async ({
                connection,
                lastDisconnect,
                qr
            }) => {

                if (qr) {

                    console.log(
                        chalk.yellow(
                            '📱 QR Code generated. Scan it with WhatsApp.'
                        )
                    );
                }

                if (
                    connection === 'connecting'
                ) {

                    console.log(
                        chalk.yellow(
                            '🔄 Connecting to WhatsApp...'
                        )
                    );
                }


                // ===============================
                // CONNECTED
                // ===============================

                if (
                    connection === 'open'
                ) {

                    console.log(
                        chalk.magenta(
                            '\n'
                        )
                    );

                    console.log(
                        chalk.yellow(
                            '🌿 Connected to => ' +
                            JSON.stringify(
                                sock.user,
                                null,
                                2
                            )
                        )
                    );


                    // Connection message
                    try {

                        const ownerJid =
                            sock.user.id
                                .split(':')[0] +
                            '@s.whatsapp.net';

                        await sock.sendMessage(
                            ownerJid,
                            {
                                text:
`🤖 *ʙᴜɴɴʏ ᴩʀɪᴍᴇ x*

✅ *Connected Successfully!*

👑 *Owner:* ᴛᴏxɪᴄ ᴩᴀʀᴠᴇᴢ
📱 *Number:* 8801760591972
⚡ *Prefix:* x
📦 *Packname:* ʙᴜɴɴʏ ᴩʀɪᴍᴇ

⏰ *Time:* ${new Date().toLocaleString()}

🟢 *Status:* Online & Ready!

🔗 *GitHub:*
https://github.com/paparvezhasan049-afk/BUNNY-PRIME-X-BOT

🚀 *Powered by ᴛᴏxɪᴄ ᴩᴀʀᴠᴇᴢ*`
                            }
                        );

                    } catch (error) {

                        console.error(
                            'Error sending connection message:',
                            error.message
                        );
                    }


                    global.botname =
                        'ʙᴜɴɴʏ ᴩʀɪᴍᴇ x';


                    await delay(2000);


                    // Console branding
                    console.log(
                        chalk.yellow(
`
╔══════════════════════════════════════╗
║        ʙᴜɴɴʏ ᴩʀɪᴍᴇ x               ║
╠══════════════════════════════════════╣
║ 👑 Owner  : ᴛᴏxɪᴄ ᴩᴀʀᴠᴇᴢ           ║
║ 📱 Number : 8801760591972           ║
║ ⚡ Prefix : x                        ║
║ 📦 Pack   : ʙᴜɴɴʏ ᴩʀɪᴍᴇ             ║
║ 🤖 Status : Connected Successfully  ║
╚══════════════════════════════════════╝
`
                        )
                    );

                    console.log(
                        chalk.green(
                            '🤖 Bot Connected Successfully! ✅'
                        )
                    );

                    console.log(
                        chalk.blue(
                            'Bot Version: ' +
                            settings.version
                        )
                    );
                }


                // ===============================
                // CONNECTION CLOSED
                // ===============================

                if (
                    connection === 'close'
                ) {

                    const statusCode =
                        lastDisconnect
                            ?.error
                            ?.output
                            ?.statusCode;

                    const shouldReconnect =
                        statusCode !==
                        DisconnectReason.loggedOut;

                    console.log(
                        chalk.red(
                            'Connection closed. Reconnecting: ' +
                            shouldReconnect
                        )
                    );


                    if (
                        statusCode ===
                            DisconnectReason.loggedOut ||
                        statusCode === 401
                    ) {

                        try {

                            rmSync(
                                './session',
                                {
                                    recursive: true,
                                    force: true
                                }
                            );

                            console.log(
                                chalk.yellow(
                                    'Session folder deleted.'
                                )
                            );

                        } catch (error) {

                            console.error(
                                'Error deleting session:',
                                error
                            );
                        }

                        console.log(
                            chalk.red(
                                'Session logged out. Please authenticate again.'
                            )
                        );

                        return;
                    }


                    if (
                        shouldReconnect
                    ) {

                        console.log(
                            chalk.yellow(
                                '🔄 Reconnecting...'
                            )
                        );

                        await delay(5000);

                        startBunnyPrimeX();
                    }
                }
            }
        );


        // ===============================
        // GROUP PARTICIPANTS
        // ===============================

        sock.ev.on(
            'group-participants.update',
            async update => {

                await handleGroupParticipantUpdate(
                    sock,
                    update
                );
            }
        );


        // ===============================
        // STATUS
        // ===============================

        sock.ev.on(
            'status.update',
            async update => {

                await handleStatus(
                    sock,
                    update
                );
            }
        );


        sock.ev.on(
            'messages.reaction',
            async update => {

                await handleStatus(
                    sock,
                    update
                );
            }
        );


        // ===============================
        // ANTICALL
        // ===============================

        const blockedCalls =
            new Set();

        sock.ev.on(
            'call',
            async calls => {

                try {

                    const {
                        readState
                    } = require(
                        './commands/anticall'
                    );

                    const state =
                        readState();

                    if (!state.enabled)
                        return;

                    for (
                        const call of calls
                    ) {

                        const jid =
                            call.from ||
                            call.peerJid ||
                            call.chatId;

                        if (!jid)
                            continue;

                        try {

                            if (
                                typeof sock.rejectCall ===
                                'function' &&
                                call.id
                            ) {

                                await sock.rejectCall(
                                    call.id,
                                    jid
                                );

                            } else if (
                                typeof sock.sendCallOfferAck ===
                                'function' &&
                                call.id
                            ) {

                                await sock.sendCallOfferAck(
                                    call.id,
                                    jid,
                                    'reject'
                                );
                            }

                        } catch {}


                        if (
                            !blockedCalls.has(jid)
                        ) {

                            blockedCalls.add(jid);

                            setTimeout(
                                () =>
                                    blockedCalls.delete(
                                        jid
                                    ),
                                60000
                            );

                            await sock.sendMessage(
                                jid,
                                {
                                    text:
                                        '📵 Anticall is enabled. Your call was rejected.'
                                }
                            );
                        }


                        setTimeout(
                            async () => {

                                try {

                                    await sock.updateBlockStatus(
                                        jid,
                                        'block'
                                    );

                                } catch {}
                            },
                            800
                        );
                    }

                } catch {}
            }
        );


        return sock;

    } catch (error) {

        console.error(
            'Error in startBunnyPrimeX:',
            error
        );

        await delay(5000);

        startBunnyPrimeX();
    }
}


// ===============================
// START BOT
// ===============================

startBunnyPrimeX().catch(
    error => {

        console.error(
            'Fatal error:',
            error
        );

        process.exit(1);
    }
);


// ===============================
// ERROR HANDLERS
// ===============================

process.on(
    'uncaughtException',
    error => {

        console.error(
            'Uncaught Exception:',
            error
        );
    }
);

process.on(
    'unhandledRejection',
    error => {

        console.error(
            'Unhandled Rejection:',
            error
        );
    }
);


// ===============================
// AUTO RELOAD
// ===============================

const file =
    require.resolve(__filename);

fs.watchFile(
    file,
    () => {

        fs.unwatchFile(file);

        console.log(
            chalk.redBright(
                '🔄 Updating ' +
                __filename
            )
        );

        delete require.cache[file];

        require(file);
    }
);