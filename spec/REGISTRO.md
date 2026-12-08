<!-- SPDX-License-Identifier: Apache-2.0 -->
<!-- Copyright (C) 2026 Jeroen van de Graaf -->
# Registration Authority (draft, LucentRegistro/1)

The Registration Authority (RA) answers one question for every election: **who may vote, and how sure are we of each person's identity?** It keeps the member data, contacts the members, confirms their identity by the methods the client chose, and hands each election a roll. It is part of the paid version of LucentVote, not of the demo.

This spec fixes the data the RA keeps and who holds it. [TITULO.md](TITULO.md) remains the reference for the methods in detail (section 4, including the gov.br declaration in 4.1), the policy format (section 5), devices and election credentials (sections 3 and 6). Where the two conflict, this spec prevails; in particular, section 3 below replaces TITULO.md section 2 (a roll key held by the client's administrators, unlocked in campaign windows).

Where this document says MUST, the behavior affects security or the protection of personal data.

## 1. Roles

| Role | Does |
|---|---|
| **Client** (union, association) | Supplies its member list, chooses the methods, approves the final roll, settles disputes about membership, and by default performs the video and in-person checks through its own staff. Runs no IT. Under the LGPD the **controller**. |
| **LucentCrypto** | Runs the whole RA: storage, contacting and automatic confirmation; video and in-person checks only as a paid extra. Under the LGPD the **operator** (processor), with a data-processing agreement per client. |
| **Member** | The person registered; becomes a voter. |
| **RA operator** | A person who performs manual confirmations (video call, in person), each with an individual login in the RA. By default a staff member of the client, following the RA's procedures; as a paid extra, a LucentCrypto employee or contractor. |
| **Voting system** | Receives the roll for an election (section 5). Has no access to the RA data. |

Clients often lack qualified IT staff, so the RA does not depend on them for keys, servers or security.

## 2. Data kept

### 2.1 Identity (per member)

| Field | Notes |
|---|---|
| Name | Full name, as in the client's records |
| Nickname | How the person is called or shown; optional |
| Member number | The client's own identifier; unique per client |
| CPF | Needed to match gov.br and ICP-Brasil signatures (the certificate carries the CPF) |

### 2.2 Contact (per member)

| Field | Used by |
|---|---|
| E-mail address | `email` |
| Cell phone number | `sms`, `whatsapp`, `call` |
| Fixed phone number | `call` |
| Postal address | `letter` |

Every field is optional; a method can be used only for members who have the data it needs.

### 2.3 Methods (enabled per client)

| Method | Needs | Confirms | Level |
|---|---|---|---|
| `email` | e-mail | control of the inbox | 1 |
| `sms` | cell | control of the number | 1 |
| `whatsapp` | cell | control of the WhatsApp account | 1 |
| `call` | cell or fixed | control of the line: an automated or operator call reads out a code | 1 |
| `letter` | postal address | access to the address: a code sent by post | 2 |
| `video` | a scheduled call | face matched against an identity document by an RA operator | 3 |
| `office` | presence | the same, in person | 3 |
| `signature` | CPF | a declaration signed with gov.br or an ICP-Brasil certificate (TITULO.md 4.1) | 3 |

Two different level-1 methods together give level 2. Codes follow TITULO.md section 4: single use, short expiry, a limit on attempts, and a fixed message saying that nobody will ever ask for the code.

### 2.4 Contact attempts (log, one entry per attempt)

| Field | Example |
|---|---|
| Member | member number |
| Date and time | 2026-12-08 15:54 |
| Channel | `sms` |
| Destination | the number or address actually used |
| Purpose | invitation, confirmation, reminder, notice of a change |
| Outcome | sent, delivered, failed, answered, no answer, code entered |
| By | the system, or the RA operator's login |

### 2.5 Identity confirmation (one record per member, with its history)

| Field | Example |
|---|---|
| Status | pending, confirmed, rejected, revoked |
| Method(s) used | `signature` |
| Level | 1, 2 or 3 |
| Date and time | when the status changed |
| Confirmed by | the system, or the RA operator's login |
| Evidence | code matched; hash of the signed declaration and the result of its checks; certificate serial number; reference of the video call |
| Binds | the contact used, and, once voters have keys, the fingerprint of the member's public key (section 5) |
| Approved by the client | for clients that approve each entry manually |

### 2.6 Never kept

Passphrases, private keys, codes after use, recordings of video calls (unless the member consents in writing), biometric images or templates, and any link between a voter and a choice.

## 3. Custody and protection

LucentCrypto holds the data and can read it; the protection is that only the RA can, only for a purpose, and every read is recorded.

- **Separation from the voting system.** The RA has its own database and its own keys. The voting system receives only the roll (section 5). The system that holds ballots MUST NOT have access to names beyond the display chosen for the board, nor to CPFs or contacts.
- **Field encryption.** CPF, contacts, postal address and evidence are encrypted field by field (AES-256-GCM) under data keys that are themselves wrapped by a master key kept in a key service separate from the database. A copy of the database alone is unreadable.
- **Finding a member without decrypting.** A blind index (HMAC-SHA-256 under an index key) of each normalized CPF, e-mail and phone number, as in TITULO.md section 2.
- **Access by role and purpose.** Sending a message decrypts one contact for that message; an RA operator sees the record of the member in front of them, not the list. Exports of the whole roll require a second person's approval.
- **Access log.** Every decryption is logged with who, what, when and why. The log is append-only and the client can inspect the entries for its members.
- **Transit.** TLS everywhere, with a post-quantum key exchange where supported.
- **Retention.**

| Data | Kept |
|---|---|
| Identity and contact | while the person is a member and the contract lasts |
| CPF | only to match signatures; deleted at once when the person stops being a member, together with any signed declaration |
| Confirmation record and evidence | until the confirmation expires (for example four years) or is revoked |
| Contact attempts | one year |
| Access log | five years |
| Signed declarations | encrypted; deleted when the confirmation expires or the person stops being a member, whichever comes first |
| Election data | 30 days after the tally; the *ata* one year |

Deletion is recorded per member (what was deleted and when), without keeping the deleted data.

## 4. Hosting and sub-operators

- **Data at rest in Brazil.** The RA database runs with a PostgreSQL provider in the São Paulo region.
- **Cloudflare** serves the site and carries requests; the RA data passes through it in transit. The voting system (ballots, board), which holds no RA data, can stay on Cloudflare.
- **Sub-operators** each need a contract: the hosting provider, Cloudflare, and the e-mail, SMS, WhatsApp, telephony, postal and video-call providers.
- **International transfers.** Any provider that processes the data abroad needs a transfer mechanism under Resolução CD/ANPD nº 19/2024, in practice the ANPD's standard contractual clauses. Cloudflare's data-processing addendum is built on the European clauses; whether it covers the ANPD clauses must be checked, or the clauses added as an addendum. Providers with servers in Brazil avoid the question.

## 5. Output to elections: the roll and the mini-PKI

For each election the RA produces a roll and the client approves it. The roll is published, frozen, on the election's public board.

**An entry** holds: the display chosen by the client (name, nickname or a code), the confirmation level, and, once voters have keys, the member's public key.

**The mini-PKI.** With keys, the RA works as a small public-key infrastructure:

| PKI part | Here |
|---|---|
| Key pairs | derived by the voter from their passphrase (Argon2id, then an HMAC label per key, as in LucentEncrypt): an identity key and one election key per election (below) |
| Registration authority | the RA, following the client's method policy |
| Certificate | the roll entry, binding a member to an election public key at a level |
| Transparency log | the frozen roll on the public board; each voter checks their own entry |
| Revocation | replacing the entry before the roll is frozen |

**Two keys from one passphrase.** One run of Argon2id gives the master key; two cheap HMAC labels give:

- the **identity key**, HMAC(master, "identity"), the same in every election. It is registered with the RA once, at the identity confirmation, and never appears on a public board;
- an **election key**, HMAC(master, "election" ‖ election id), different in each election. Only this key appears on the board.

**Registering the identity key.** The confirmation that binds it (section 2.5) MUST check its fingerprint with the member through a method of the required level: read aloud on a video call or in person, or included in the declaration the member signs with gov.br, which then binds the CPF to the key.

**Binding an election key, with no new identity check.** For each election the member types the passphrase once; the device derives both keys, signs the election public key with the identity key, and sends it to the RA. The RA checks the signature against the registered identity key and puts the election key in that election's roll.

**Unlinkability.** Boards of different elections show different keys, so the public cannot tell that the same member voted in both. Only the RA links them, through the identity key, which it keeps with the member's record.

**A forgotten passphrase** means a new identity confirmation and a new identity key. To keep members using their passphrase, the RA MAY ask them to bind a key, or simply to confirm it, once a year. A passkey MAY replace the passphrase for members who prefer it, with the same two roles.

**Authentication at voting time** is then a signature by the voter's key on their ballot paper (the tracking codes), which anyone can check against the roll. Neither the client nor LucentCrypto can vote in a member's name. Until voter keys exist, the personal voting link of the current version is used, later sent encrypted to the member's public link.

## 6. Personal data (LGPD)

Not legal advice; to be reviewed by a lawyer specialised in the LGPD before the first contract.

- **Roles:** the client is the controller and LucentCrypto the operator, with a data-processing agreement (standard template) that lists the data, the purposes, the sub-operators, the retention and the security measures of section 3.
- **Records:** a record of the processing operations and a data protection impact report (RIPD), since the data includes CPF and serves elections.
- **Encarregado:** optional for an operator, but LucentCrypto appoints one.
- **Incidents:** a response plan. Field encryption with separate keys is the measure that makes leaked data unintelligible.
- **Rights of the member:** to see, correct and delete their data, through the client; deleting revokes the confirmation.

## 7. Open points

Postponed until a first client:

1. Cloudflare's coverage of the ANPD standard contractual clauses.
2. Choice of the PostgreSQL provider in São Paulo, and of the key service.

To study:

3. WhatsApp: an official business account, which provider, and the cost per message.
