import { z } from 'zod';

// ======================== PASSWORD POLICY & SAFETY HELPERS ========================

export const PASSWORD_MIN_LENGTH = 8;
export const PASSWORD_MAX_LENGTH = 128;

export const PASSWORD_REQUIREMENTS = [
  'At least 8 characters long',
  'Avoid common, sequential, or breached passwords',
  'Letters, numbers & symbols are optional',
] as const;

// Precomputed SHA-256 digests of normalized (trimmed + lowercased) common & leaked passwords.
const COMPROMISED_PASSWORD_SHA256 = new Set<string>([
  '5e884898da28047151d0e56f8dc6292773603d0d6aabbdd62a11ef721d1542d8',
  '0b14d501a594442a01c6859541bcb3e8164d183d32937b851835442f69d5c94e',
  'b3d17ebbe4f2b75d27b6309cfaae1487b667301a73951e7d523a039cd2dfe110',
  'ef92b778bafe771e89245b89ecbc08a44a4e166c06659911881f383d4473e94f',
  'b9c950640e1b3740e98acb93e669c65766f6670dd1609ba91ff41052ba48c6f3',
  '8f0e2f76e22b43e2855189877e7dc1e1e7d98c226c95db247cd1d547928334a9',
  '0fd205965ce169b5c023282bb5fa2e239b6716726db5defaa8ceff225be805dc',
  'a075d17f3d453073853f813838c15b8023b8c487038436354fe599c3942e1f95',
  'c48bf74cfd3f2aae498a8d16f682a9189ef602f35df6dac5c6a53e3e1badbf5d',
  'ef797c8118f02dfb649607dd5d3f8c7623048c9c063d532cc95c5ed7a898a64f',
  '15e2b0d3c33891ebb0f1ef609ec419420c20e320ce94c65fbc8c3312448eb225',
  'c775e7b757ede630cd0aa1113bd102661ab38829ca52a6422ab782862f268646',
  '17756315ebd47b7110359fc7b168179bf6f2df3646fcc888bc8aa05c78b38ac1',
  '8a9bcf1e51e812d0af8465a8dbcc9f741064bf0af3b3d08e6b0246437c19f7fb',
  '4e20613ec3a63732f98630b9429e1600d47a08f059496d39ffd353f0c3038f39',
  'ee79976c9380d5e337fc1c095ece8c8f22f91f306ceeb161fa51fecede2c4ba1',
  '7e071fd9b023ed8f18458a73613a0834f6220bd5cc50357ba3493c6040a9ea8c',
  '33a7d3da476a32ac237b3f603a1be62fad00299e0d4b5a8db8d913104edec629',
  '1718c24b10aeb8099e3fc44960ab6949ab76a267352459f203ea1036bec382c2',
  'fe7ca4ea0a8715222bf5f4d6c6d1bb962ddc1189f072c6c7e2d20688b1083e81',
  '4f9f10b304cfe9b2b11fcb1387f694e18f08ea358c7e9f567434d3ad6cbd7fc4',
  'a17444550e2c127b02ea1c197bcffa422c21713040f53d5c2ca7925419bccf7f',
  'daaad6e5604e8e17bd9f108d91e26afe6281dac8fda0091040a7a6d7bd9b43b5',
  '9c6d405bba2db24bfbd22fc7ff74b39bd9c5e9c6ce66299c6519be517e6ed7c6',
  '9a900403ac313ba27a1bc81f0932652b8020dac92c234d98fa0b06bf0040ecfd',
  '2e844ad651c6b9a69cbe8f887b6a74dd3b9fc489aae777701e6e2d0d523a0cfb',
  '9b0eb22aef89516d6fb4b31ccf008a68abe0d10a3fc606316389613eccf96854',
  'fcc3a23fc7232cc89c7cb0f23d8774fefb73d7dc2ab22e6a1b6b8b202b4dcc91',
  'a68349561396ec264a350847024a4521d00beaa3358660c2709a80f31c7acdd0',
  '240be518fabd2724ddb6f04eeb1da5967448d7e831c08c8fa822809f74c720a9',
  '4194d1706ed1f408d5e02d672777019f4d5385c766a8c6ca8acba3167d36a7b9',
  'e4ad93ca07acb8d908a3aa41e920ea4f4ef4f26e7f86cf8291c5db289780a5ae',
  'a941a4c4fd0c01cddef61b8be963bf4c1e2b0811c037ce3f1835fddf6ef6c223',
  '04e77bf8f95cb3e1a36a59d1e93857c411930db646b46c218a0352e432023cf2',
  '6382deaf1f5dc6e792b76db4a4a7bf2ba468884e000b25e7928e621e27fb23cb',
  '59945da25d2521045b4bc84db7d5fd44b2c5511fe7cc247a8ce5a79bcd74a1c2',
  'a01edad91c00abe7be5b72b5e36bf4ce3c6f26e8bce3340eba365642813ab8b6',
  'f02c96357481972443a2eb6d2861c803fa7790fb7d0225b2f54b6beba964f4ad',
  '43745073dc9c4be055e9397f93618269547ff967fee6fad0d91e21651871a2b6',
  '4cb48ed6cefe9853cacd04ff0781db81bcdc417641761b637addc5cc000b2c69',
  '703b0a3d6ad75b649a28adde7d83c6251da457549263bc7ff45ec709b0a8448b',
  '057ba03d6c44104863dc7361fe4578965d1887360f90a0895882e58a6248fc86',
  '203b70b5ae883932161bbd0bded9357e763e63afce98b16230be33f0b94c2cc5',
  'fee9bdfc5e09de5926d00ef09756f14238ce3fc29e235144bf73ff2d00af45a0',
  '76ef0c9eb114389b78889a7f2a53ddc9f6cccb6373143d36610ffbb0fa47f1f8',
  'e9cee71ab932fde863338d08be4de9dfe39ea049bdafb342ce659ec5450b69ae',
  '14f8f4bb8c0e79a02670a5fea5682da717a5b3d3dc7b1706f7a4bab9afae18c2',
  'e3e93b60bd722ced25a041f65afd4e396e2bafe57e0c3de0c8b6b0aa8b054506',
  '5be0888bbe2087f962fee5748d9cf52e37e4c6a24af79675ff7e1ca0a1b12739',
  '5c80565db6f29da0b01aa12522c37b32f121cbe47a861ef7f006cb22922dffa1',
  '9257970bc4c4163c673336f01cb5ceb1180214012ddb1b438ec5696948fd9121',
  '6e100364803bdef1515086726ec2cc71f52b655648718faf2840949a4acc5f1b',
  '72ab994fa2eb426c051ef59cad617750bfe06d7cf6311285ff79c19c32afd236',
  '28f0116ef42bf718324946f13d787a1d41274a08335d52ee833d5b577f02a32a',
  '74fca0325b5fdb3a34badb40a2581cfbd5344187e8d3432952a5abc0929c1246',
  '73cd1b16c4fb83061ad18a0b29b9643a68d4640075a466dc9e51682f84a847f5',
  'aacb7258978693ba08e2d79a4b85f4516f4e541cdecf5b110e47e23a8863d483',
  '2f8815810098c2ff75da3fca5322280f0f46a1091b4f80929fb92484f8c30e9c',
  '6793b93aadfd1f4be130739c4639706a7751495481e24e71a63349296b8465ce',
  'dfb6662bf7af354c9fc1b731bbd4343f78345e8ffac57e433f4b95cfce9b54cb',
  'aa97302150fce811425cd84537028a5afbe37e3f1362ad45a51d467e17afdc9c',
  '3b0fe0d342e9fa16a5c68dbba33f2e63c024f72a9d4c1ce1028570101d5229ff',
  '85738f8f9a7f1b04b5329c590ebcb9e425925c6d0984089c43a022de4f19c281',
  '982a732d3456fcabdb7a4223ea903abf14b96c4e8472c27f7199702f57273c46',
  '3de9273e88d1153033fccc7574cc168a51022a55738bff6727ae581e8c19380f',
  'bd94dcda26fccb4e68d6a31f9b5aac0b571ae266d822620e901ef7ebe3a11d4f',
  '831c237928e6212bedaa4451a514ace3174562f6761f6a157a2fe5082b36e2fb',
  '937e8d5fbb48bd4949536cd65b8d35c426b80d2f830c5c308e2cdec422ae2244',
  '0ead2060b65992dca4769af601a1b3a35ef38cfad2c2c465bb160ea764157c5d',
  '08d017a7f6a485735df6022f51f5b4a9c0b6fc3f0d4be1a2ead8bf9135a99993',
  '9e861941ad8bf5bcb649e5fde92d712528200a216018c2437371498e6ab7683d',
  '68c51aba8bd761fec11657cd7781d9abac8ef27ecaba0320b55961b8e49001b5',
  'e647708a52060743eb1dc963732cfedc1ea1db3a1785da3fb9c50dd3954fd708',
  '74d91c557471ae2be44157b3ae7e93f2f26fe67427b6ce91894ebf4f325f90e8',
  'c5508df96097559eba53e0301aaf688926e0c3c6c5568883defcc6823b6c9e3f',
  'adba6c0ec8a8d89efb03de642427a09302fa4f7474989ecf33fd545a30d2ff5b',
  '9b92ee172adb37f11c2edab50cfe9b9e95c7b211c2f403d0d2e7b5ca6b726893',
  'b8a98203ec9d769d748b532cd77e452e31270cff2369717171175462fb1c0770',
  '7f2774b22f2ce1d0100fd552618dcedd6588ad4ea016659d9c5e11d8b71728db',
  'd24259be13407e0d132337bd8398ee9aaff43a249c38d0bf222429f311c9c939',
  '9ce8db922a8f4a7abd859adee70bd8b7a63321265487da54cf4bed6a69eb3e1b',
  '01621148306fc8fb7c2b95eeb5c37e375f90db53cf8313ea87c9c34c05b7e0e5',
  '6cc1efdf09dd35017ae63f538583c2d4be8ed1569a99d2c0bce8ae6af3fd5b39',
  '5ec772f3a2b5a18a3cb110dcdddfcd03e2039986a6ea35f40e18860d96bfc050',
  '477c53af2f3e7236c1692eb9b459345fe9642b3f985bc0deea04046db4204eef',
  '81cbf4e1b0daeb7bcfbb88952b2739b9847530f9dcff1a59a3d3a439239b9dcf',
  '80993f054bf2fdd3708dac58005012d511cf335f5607a3c50b717df93cb174f6',
  '7499aced43869b27f505701e4edc737f0cc346add1240d4ba86fbfa251e0fc35',
  '5e737f891db1175442a39fde73e51d781a545506d71c95477a6deb5988bd7f9a',
  'fcfd075cbe367c158d5cfaa31fa06656a3e68f626388d96ee81b35dda4310b58',
  '8f398886c326b5f8f07b20ac250c87de6723e062474465273fe1524f2b9092fa',
  'ef51306214d9a6361ee1d5b452e6d2bb70dc7ebb85bf9e02c3d4747fb57d6bec',
  '4d4f26369171994f3a46776ee2d88494fb9955800a5bb6261c016c4bb9f30b56',
  '312433c28349f63c4f387953ff337046e794bea0f9b9ebfcb08e90046ded9c76',
]);

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

/** Synchronous cross-runtime UTF-8 SHA-256 hex digest (works in Node, Browser, and Hermes). */
export function sha256HexSync(input: string): string {
  const utf8 = unescape(encodeURIComponent(input));
  const msgLen = utf8.length;
  const totalBytes = Math.ceil((msgLen + 9) / 64) * 64;
  const bytes = new Uint8Array(totalBytes);
  for (let i = 0; i < msgLen; i++) bytes[i] = utf8.charCodeAt(i);
  bytes[msgLen] = 0x80;
  const bitLenHi = Math.floor((msgLen * 8) / 0x100000000);
  const bitLenLo = (msgLen * 8) >>> 0;
  const view = new DataView(bytes.buffer);
  view.setUint32(totalBytes - 8, bitLenHi, false);
  view.setUint32(totalBytes - 4, bitLenLo, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));

  for (let offset = 0; offset < totalBytes; offset += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(offset + i * 4, false);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15]!, 7) ^ rotr(w[i - 15]!, 18) ^ (w[i - 15]! >>> 3);
      const s1 = rotr(w[i - 2]!, 17) ^ rotr(w[i - 2]!, 19) ^ (w[i - 2]! >>> 10);
      w[i] = (w[i - 16]! + s0 + w[i - 7]! + s1) >>> 0;
    }
    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + S1 + ch + SHA256_K[i]! + w[i]!) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (S0 + maj) >>> 0;
      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((n) => n.toString(16).padStart(8, '0'))
    .join('');
}

function isSimpleSequentialOrRepeated(normalized: string): boolean {
  if (!normalized) return true;
  if (new Set(normalized).size <= 2) return true;
  if (normalized.length % 2 === 0 && new Set(normalized.match(/.{1,2}/g) ?? []).size === 1) {
    return true;
  }
  let asc = true;
  let desc = true;
  for (let i = 1; i < normalized.length; i++) {
    const diff = normalized.charCodeAt(i) - normalized.charCodeAt(i - 1);
    if (diff !== 1) asc = false;
    if (diff !== -1) desc = false;
  }
  return asc || desc;
}

export function isCommonOrCompromisedPassword(password: string): boolean {
  const trimmed = password.trim();
  if (!trimmed) return true;
  const normalized = trimmed.toLowerCase();
  if (isSimpleSequentialOrRepeated(normalized)) return true;
  return COMPROMISED_PASSWORD_SHA256.has(sha256HexSync(normalized));
}

export function matchesPersonalIdentifier(
  password: string,
  context?: { email?: string; displayName?: string; phoneNumber?: string },
): boolean {
  if (!context) return false;
  const lower = password.trim().toLowerCase();
  if (!lower) return false;
  if (context.email) {
    const local = context.email.trim().toLowerCase().split('@')[0] ?? '';
    if (local.length >= 4 && lower === local) return true;
  }
  if (context.displayName) {
    const tokens = context.displayName
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter((t) => t.length >= 4);
    if (tokens.some((t) => lower === t)) return true;
  }
  if (context.phoneNumber) {
    const digits = context.phoneNumber.replace(/\D/g, '');
    if (digits.length >= 6 && lower === digits.slice(-digits.length)) return true;
  }
  return false;
}

export interface PasswordStrengthResult {
  score: 0 | 1 | 2 | 3 | 4;
  label: 'Too short' | 'Weak' | 'Fair' | 'Good' | 'Strong';
  percent: number;
}

export function computePasswordStrength(password: string): PasswordStrengthResult {
  if (password.length < PASSWORD_MIN_LENGTH) {
    return { score: 0, label: 'Too short', percent: password.length > 0 ? 15 : 0 };
  }
  if (isCommonOrCompromisedPassword(password)) {
    return { score: 1, label: 'Weak', percent: 25 };
  }

  let points = 1;
  if (password.length >= 12) points += 1;
  if (password.length >= 16) points += 1;
  const uniqueChars = new Set(password).size;
  if (uniqueChars >= 6) points += 1;
  const varieties =
    Number(/[a-z]/.test(password)) +
    Number(/[A-Z]/.test(password)) +
    Number(/[0-9]/.test(password)) +
    Number(/[^a-zA-Z0-9]/.test(password));
  if (varieties >= 2) points += 1;

  if (points <= 1) return { score: 1, label: 'Weak', percent: 35 };
  if (points === 2) return { score: 2, label: 'Fair', percent: 55 };
  if (points === 3) return { score: 3, label: 'Good', percent: 80 };
  return { score: 4, label: 'Strong', percent: 100 };
}

export interface PasswordEvaluation {
  valid: boolean;
  minLengthMet: boolean;
  notBlankMet: boolean;
  notCommonMet: boolean;
  notPersonalMet: boolean;
  matchesConfirm: boolean | null;
  error: string | null;
  confirmError: string | null;
  strength: PasswordStrengthResult;
}

export function evaluatePasswordPolicy(
  password: string,
  confirmPassword?: string,
  context?: { email?: string; displayName?: string; phoneNumber?: string },
): PasswordEvaluation {
  const minLengthMet = password.length >= PASSWORD_MIN_LENGTH && password.length <= PASSWORD_MAX_LENGTH;
  const notBlankMet = password.trim().length > 0;
  const notCommonMet = minLengthMet && notBlankMet && !isCommonOrCompromisedPassword(password);
  const notPersonalMet = !matchesPersonalIdentifier(password, context);

  let error: string | null = null;
  if (password.length < PASSWORD_MIN_LENGTH) {
    error = `Password must be at least ${PASSWORD_MIN_LENGTH} characters`;
  } else if (password.length > PASSWORD_MAX_LENGTH) {
    error = `Password must be at most ${PASSWORD_MAX_LENGTH} characters`;
  } else if (!notBlankMet) {
    error = 'Password cannot consist only of spaces';
  } else if (!notCommonMet) {
    error = 'This password is too common or has appeared in known leaks. Choose a more unique password or passphrase.';
  } else if (!notPersonalMet) {
    error = 'Password cannot match your name, email, or phone number.';
  }

  let matchesConfirm: boolean | null = null;
  let confirmError: string | null = null;
  if (confirmPassword !== undefined) {
    matchesConfirm = confirmPassword.length > 0 && confirmPassword === password;
    if (confirmPassword !== password) {
      confirmError = 'Passwords do not match';
    }
  }

  return {
    valid: !error && (confirmError === null),
    minLengthMet,
    notBlankMet,
    notCommonMet,
    notPersonalMet,
    matchesConfirm,
    error,
    confirmError,
    strength: computePasswordStrength(password),
  };
}

// ======================== ENUMS & CONSTANTS ========================

export const AcademicRoleSchema = z.enum(['STUDENT', 'FACULTY', 'STAFF', 'ALUMNI']);
export type AcademicRole = z.infer<typeof AcademicRoleSchema>;

export const PlatformRoleSchema = z.enum(['USER', 'PLATFORM_ADMIN']);
export type PlatformRole = z.infer<typeof PlatformRoleSchema>;

export const InstitutionRoleSchema = z.enum(['INSTITUTION_ADMIN', 'FACULTY', 'STUDENT', 'STAFF']);
export type InstitutionRole = z.infer<typeof InstitutionRoleSchema>;

export const FacultyVerificationStatusSchema = z.enum(['PENDING', 'APPROVED', 'REJECTED']);
export type FacultyVerificationStatus = z.infer<typeof FacultyVerificationStatusSchema>;

export const SubjectKindSchema = z.enum(['OFFICIAL', 'PEER_STUDY', 'PERSONAL']);
export type SubjectKind = z.infer<typeof SubjectKindSchema>;

export const EnrollmentStatusSchema = z.enum(['ACTIVE', 'PENDING', 'REMOVED', 'SUSPENDED']);
export type EnrollmentStatus = z.infer<typeof EnrollmentStatusSchema>;

export const ResourceModerationStatusSchema = z.enum(['APPROVED', 'PENDING', 'REJECTED']);
export type ResourceModerationStatus = z.infer<typeof ResourceModerationStatusSchema>;

export const AnnouncementAudienceSchema = z.enum(['ALL_MEMBERS', 'STUDENTS_ONLY', 'FACULTY_MODS']);
export type AnnouncementAudience = z.infer<typeof AnnouncementAudienceSchema>;

export const AuditActionSchema = z.enum([
  'ROLE_ASSIGNED',
  'FACULTY_APPROVED',
  'FACULTY_REJECTED',
  'INSTITUTION_CREATED',
  'OFFICIAL_SUBJECT_CREATED',
  'ENROLLMENT_UPDATED',
  'MEMBER_REMOVED',
  'ANNOUNCEMENT_CREATED',
  'ANNOUNCEMENT_UPDATED',
  'ANNOUNCEMENT_DELETED',
  'RESOURCE_MODERATED',
  'RESOURCE_VERSIONED',
  'REPORT_MODERATED',
  'REPORTED_CONTENT_ACCESSED',
  'PLATFORM_ADMIN_BOOTSTRAP',
  'OWNERSHIP_TRANSFERRED',
  'INVITE_REVOKED',
]);
export type AuditAction = z.infer<typeof AuditActionSchema>;

export const CommunityCategorySchema = z.enum(['COURSE', 'CLUB', 'PROJECT', 'DEPARTMENT']);
export type CommunityCategory = z.infer<typeof CommunityCategorySchema>;

export const CommunityVisibilitySchema = z.enum(['PUBLIC', 'PRIVATE']);
export type CommunityVisibility = z.infer<typeof CommunityVisibilitySchema>;

export const CommunityRoleSchema = z.enum(['OWNER', 'ADMIN', 'MODERATOR', 'MEMBER']);
export type CommunityRole = z.infer<typeof CommunityRoleSchema>;

export const ConversationTypeSchema = z.enum(['DIRECT', 'GROUP', 'CHANNEL', 'SELF']);
export type ConversationType = z.infer<typeof ConversationTypeSchema>;

export const MessageTypeSchema = z.enum(['TEXT', 'FILE', 'SYSTEM', 'POLL']);
export type MessageType = z.infer<typeof MessageTypeSchema>;

export const FlashcardRatingSchema = z.enum(['NEW', 'REPEAT', 'HARD', 'OKAY', 'EASY']);
export type FlashcardRating = z.infer<typeof FlashcardRatingSchema>;

export const NotificationTypeSchema = z.enum([
  'MESSAGE',
  'GROUP_MESSAGE',
  'MENTION',
  'COMMUNITY_INVITE',
  'ROLE_CHANGE',
  'REPORT_UPDATE',
  'EVENT_REMINDER',
  'DOUBT_ANSWERED',
  'DOUBT_ACCEPTED',
  'ANNOUNCEMENT',
  'RESOURCE_NEW',
  'RESOURCE_MODERATION',
  'ENROLLMENT_APPROVED',
  'ENROLLMENT_REQUEST',
  'FACULTY_VERIFICATION',
]);
export type NotificationType = z.infer<typeof NotificationTypeSchema>;

export const ReportTargetTypeSchema = z.enum(['USER', 'MESSAGE', 'COMMUNITY', 'RESOURCE']);
export type ReportTargetType = z.infer<typeof ReportTargetTypeSchema>;

export const ReportStatusSchema = z.enum(['OPEN', 'REVIEWING', 'RESOLVED', 'DISMISSED']);
export type ReportStatus = z.infer<typeof ReportStatusSchema>;

export const ResourceCategorySchema = z.enum([
  'NOTES',
  'SLIDES',
  'ASSIGNMENT',
  'PAPER',
  'CODE',
  'PYQ',
  'IMPORTANT_QUESTIONS',
  'LAB',
  'OTHER',
]);
export type ResourceCategory = z.infer<typeof ResourceCategorySchema>;

export const AcademicEventTypeSchema = z.enum(['DEADLINE', 'EXAM', 'LECTURE', 'MILESTONE', 'CLUB_EVENT']);
export type AcademicEventType = z.infer<typeof AcademicEventTypeSchema>;

export const KnowledgeScopeSchema = z.enum(['PERSONAL', 'SUBJECT']);
export type KnowledgeScope = z.infer<typeof KnowledgeScopeSchema>;

export const KnowledgeReviewStatusSchema = z.enum(['APPROVED', 'PENDING', 'REJECTED']);
export type KnowledgeReviewStatus = z.infer<typeof KnowledgeReviewStatusSchema>;

export const QuestionStatusSchema = z.enum(['OPEN', 'RESOLVED']);
export type QuestionStatus = z.infer<typeof QuestionStatusSchema>;

export const DevicePlatformSchema = z.enum(['ANDROID', 'IOS', 'WEB']);
export type DevicePlatform = z.infer<typeof DevicePlatformSchema>;

export const ALLOWED_UPLOAD_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'image/gif',
  'audio/webm',
  'audio/mp4',
  'audio/m4a',
  'audio/aac',
  'audio/ogg',
  'audio/mpeg',
  'audio/wav',
  'video/mp4',
  'video/quicktime',
  'video/webm',
  'application/pdf',
  'text/plain',
  'text/csv',
  'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.ms-powerpoint',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.ms-excel',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/zip',
] as const;

export const MAX_UPLOAD_BYTES = 15 * 1024 * 1024; // 15 MB

const EXTENSION_MIME_MAP: Record<string, (typeof ALLOWED_UPLOAD_MIME_TYPES)[number]> = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.webm': 'video/webm',
  '.mp4': 'video/mp4',
  '.mov': 'video/quicktime',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.ogg': 'audio/ogg',
  '.opus': 'audio/ogg',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.pdf': 'application/pdf',
  '.txt': 'text/plain',
  '.log': 'text/plain',
  '.md': 'text/plain',
  '.csv': 'text/csv',
  '.doc': 'application/msword',
  '.docx': 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  '.ppt': 'application/vnd.ms-powerpoint',
  '.pptx': 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  '.xls': 'application/vnd.ms-excel',
  '.xlsx': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  '.zip': 'application/zip',
};

export function resolveUploadMimeType(
  fileName: string,
  reportedMimeType?: string | null,
): string | null {
  let normalized = (reportedMimeType ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
  if (normalized === 'audio/x-m4a') normalized = 'audio/m4a';
  if (normalized === 'audio/mp3') normalized = 'audio/mpeg';
  if (
    normalized &&
    normalized !== 'application/octet-stream' &&
    ALLOWED_UPLOAD_MIME_TYPES.includes(normalized as (typeof ALLOWED_UPLOAD_MIME_TYPES)[number])
  ) {
    return normalized;
  }
  const dotIdx = fileName.lastIndexOf('.');
  if (dotIdx !== -1) {
    const ext = fileName.slice(dotIdx).toLowerCase();
    if (EXTENSION_MIME_MAP[ext]) {
      return EXTENSION_MIME_MAP[ext];
    }
  }
  return normalized || null;
}

export function normalizePhoneNumber(raw?: string | null, defaultCountryCode = '+91'): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const cleaned = trimmed.replace(/[\s()-]/g, '');
  if (cleaned.startsWith('00')) {
    const intl = `+${cleaned.slice(2)}`;
    return /^\+[1-9]\d{6,14}$/.test(intl) ? intl : null;
  }
  if (cleaned.startsWith('+')) {
    return /^\+[1-9]\d{6,14}$/.test(cleaned) ? cleaned : null;
  }
  const digits = cleaned.replace(/\D/g, '');
  if (!digits) return null;
  // Handle domestic 10-digit mobile numbers or leading 0 domestic trunk format (e.g. 09876543210 -> +919876543210)
  if (digits.length === 10 && /^[6-9]\d{9}$/.test(digits)) {
    return `${defaultCountryCode}${digits}`;
  }
  if (digits.length === 11 && digits.startsWith('0') && /^0[6-9]\d{9}$/.test(digits)) {
    return `${defaultCountryCode}${digits.slice(1)}`;
  }
  // E.g. 919876543210 or 14155551234 -> +...
  if (digits.length >= 10 && digits.length <= 15 && /^[1-9]\d{9,14}$/.test(digits)) {
    return `+${digits}`;
  }
  return null;
}

export function formatFileTypeLabel(mimeType?: string | null, fileName?: string | null): string {
  const resolved = resolveUploadMimeType(fileName ?? '', mimeType) ?? '';
  const mime = (resolved || mimeType || '').toLowerCase();
  const cleanName = (fileName ?? '').trim();
  const ext = cleanName.includes('.') ? cleanName.split('.').pop()?.replace(/[^a-zA-Z0-9]/g, '').toUpperCase() ?? '' : '';
  if (mime === 'application/pdf' || ext === 'PDF') return 'PDF';
  if (mime.includes('wordprocessingml') || mime === 'application/msword' || ext === 'DOCX' || ext === 'DOC') {
    return ext === 'DOC' || mime === 'application/msword' ? 'DOC' : 'DOCX';
  }
  if (mime.includes('presentationml') || mime === 'application/vnd.ms-powerpoint' || ext === 'PPTX' || ext === 'PPT') {
    return ext === 'PPT' || mime === 'application/vnd.ms-powerpoint' ? 'PPT' : 'PPTX';
  }
  if (mime.includes('spreadsheetml') || mime === 'application/vnd.ms-excel' || ext === 'XLSX' || ext === 'XLS') {
    return ext === 'XLS' || mime === 'application/vnd.ms-excel' ? 'XLS' : 'XLSX';
  }
  if (mime === 'text/csv' || ext === 'CSV') return 'CSV';
  if (mime === 'text/plain' || ext === 'TXT') return 'TXT';
  if (mime.includes('zip') || ext === 'ZIP') return 'ZIP';
  if (mime.startsWith('image/')) return ext || 'Image';
  if (mime.startsWith('audio/')) return ext || 'Audio';
  if (mime.startsWith('video/')) return ext || 'Video';
  return ext || 'Document';
}

export function resolveAttachmentDisplayName(
  originalName?: string | null,
  url?: string | null,
  fallback = 'Attachment',
): string {
  const clean = (originalName ?? '').trim();
  if (clean) return clean;
  if (url) {
    try {
      const decoded = decodeURIComponent(url.split('?')[0] ?? '');
      const seg = decoded.split('/').pop() ?? '';
      const stripped = seg.replace(/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}-/i, '').trim();
      if (stripped) return stripped;
    } catch {
      // Ignore malformed URI components in legacy URLs
    }
  }
  return fallback;
}

export function formatFileSizeLabel(bytes?: number | null): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes < 0) return '0 B';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

export function formatAttachmentMetadata(
  mimeType?: string | null,
  fileName?: string | null,
  sizeBytes?: number | null,
): string {
  const typeLabel = formatFileTypeLabel(mimeType, fileName);
  if (typeof sizeBytes === 'number' && Number.isFinite(sizeBytes) && sizeBytes > 0) {
    return `${typeLabel} · ${formatFileSizeLabel(sizeBytes)}`;
  }
  return typeLabel;
}

// ======================== AUTH & PROFILE SCHEMAS ========================

export const PasswordSchema = z
  .string()
  .min(PASSWORD_MIN_LENGTH, `Password must be at least ${PASSWORD_MIN_LENGTH} characters`)
  .max(PASSWORD_MAX_LENGTH, `Password must be at most ${PASSWORD_MAX_LENGTH} characters`)
  .refine((val) => val.trim().length > 0, 'Password cannot consist only of spaces')
  .refine(
    (val) => !isCommonOrCompromisedPassword(val),
    'This password is too common or has appeared in known leaks. Choose a more unique password or passphrase.',
  );

export const RegisterSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address').max(255).toLowerCase(),
    password: PasswordSchema,
    confirmPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
    phoneNumber: z
      .string()
      .trim()
      .transform((val) => val.replace(/[\s()-]/g, ''))
      .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Enter a valid phone number with country code (e.g. +919876543210)'))
      .optional(),
    acceptedTerms: z.boolean().optional(),
    displayName: z
      .string()
      .trim()
      .min(2, 'Full name must be at least 2 characters')
      .max(80, 'Full name must be 80 characters or fewer'),
    username: z
      .string()
      .trim()
      .min(3, 'Username must be at least 3 characters')
      .max(32, 'Username must be 32 characters or fewer')
      .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores')
      .toLowerCase()
      .optional(),
    academicRole: AcademicRoleSchema.default('STUDENT'),
    requestFacultyVerification: z.boolean().optional(),
    institutionId: z.string().uuid().optional(),
    institution: z.string().trim().min(2).max(120).optional().or(z.literal('')),
    department: z.string().trim().max(100).optional().or(z.literal('')),
    graduationYear: z.number().int().min(1980).max(2040).nullable().optional(),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
    if (
      matchesPersonalIdentifier(data.password, {
        email: data.email,
        displayName: data.displayName,
        phoneNumber: data.phoneNumber,
      })
    ) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['password'],
        message: 'Password cannot match your name, email, or phone number.',
      });
    }
    void evaluatePasswordPolicy;
  });

export const LoginSchema = z.object({
  identifier: z.string().trim().min(1).max(255),
  password: z.string().min(1).max(128),
});

export const ForgotPasswordSchema = z.object({
  email: z.string().trim().email('Enter a valid email address').max(255).toLowerCase(),
});

export const ResetPasswordSchema = z
  .object({
    token: z.string().trim().min(16, 'Reset token is invalid or incomplete').max(256),
    password: PasswordSchema,
    confirmPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
  });

export const VerifyEmailSchema = z.object({
  token: z.string().trim().min(16).max(256),
});

export const E164PhoneSchema = z
  .string()
  .trim()
  .transform((val) => normalizePhoneNumber(val) ?? val.replace(/[\s()-]/g, ''))
  .pipe(z.string().regex(/^\+[1-9]\d{6,14}$/, 'Enter a valid phone number in E.164 format (e.g. +919876543210)'));

export const OtpPurposeSchema = z.enum([
  'LOGIN',
  'REGISTER',
  'LINK',
  'CHANGE',
  'RECOVERY',
  'VERIFY_EMAIL',
  'CHANGE_EMAIL',
  'SET_PASSWORD',
]);
export type OtpPurpose = z.infer<typeof OtpPurposeSchema>;

export const RequestEmailOtpSchema = z.object({
  email: z.string().trim().email().max(255).toLowerCase(),
  purpose: z.enum(['VERIFY_EMAIL', 'CHANGE_EMAIL', 'RECOVERY', 'SET_PASSWORD']).default('VERIFY_EMAIL'),
});

export const VerifyEmailOtpSchema = z.object({
  email: z.string().trim().email().max(255).toLowerCase(),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
  purpose: z.enum(['VERIFY_EMAIL', 'CHANGE_EMAIL']).default('VERIFY_EMAIL'),
});

export const ChangePendingEmailSchema = z.object({
  currentEmail: z.string().trim().email().max(255).toLowerCase(),
  newEmail: z.string().trim().email().max(255).toLowerCase(),
  password: z.string().min(1).max(128).optional(),
  pendingToken: z.string().min(16).max(512).optional(),
});

export const RequestEmailChangeSchema = z.object({
  newEmail: z.string().trim().email().max(255).toLowerCase(),
  password: z.string().min(1).max(128).optional(),
});

export const ConfirmEmailChangeSchema = z.object({
  newEmail: z.string().trim().email().max(255).toLowerCase(),
  code: z.string().trim().regex(/^\d{6}$/, 'Enter the 6-digit verification code'),
});

export const SetCredentialSchema = z
  .object({
    email: z.string().trim().email('Enter a valid email address').max(255).toLowerCase().optional(),
    password: PasswordSchema,
    confirmPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
    currentPassword: z.string().min(1, 'Current password is required').max(PASSWORD_MAX_LENGTH).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
  });

export const AnnouncementCategorySchema = z.enum([
  'GENERAL',
  'ASSIGNMENT',
  'TEST',
  'EXAM',
  'CLASS_REMINDER',
  'STUDY_UPDATE',
]);
export type AnnouncementCategory = z.infer<typeof AnnouncementCategorySchema>;

export const GroupInvitePolicySchema = z.enum(['EVERYONE', 'CONTACTS', 'NOBODY']);
export type GroupInvitePolicy = z.infer<typeof GroupInvitePolicySchema>;

export const RequestPhoneOtpSchema = z.object({
  phoneNumber: E164PhoneSchema,
  purpose: OtpPurposeSchema.default('LOGIN'),
});

export const VerifyPhoneOtpSchema = z.object({
  phoneNumber: E164PhoneSchema,
  code: z.string().trim().regex(/^\d{6}$/, 'OTP must be a 6-digit code'),
  purpose: OtpPurposeSchema.default('LOGIN'),
  displayName: z.string().trim().min(2).max(80).optional(),
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/, 'Username may only contain letters, numbers, and underscores')
    .toLowerCase()
    .optional(),
  academicRole: AcademicRoleSchema.optional(),
  institutionId: z.string().uuid().optional(),
  institution: z.string().trim().max(120).optional().or(z.literal('')),
  department: z.string().trim().max(100).optional().or(z.literal('')),
  graduationYear: z.number().int().min(1980).max(2040).nullable().optional(),
  requestFacultyVerification: z.boolean().optional(),
  password: PasswordSchema.optional(),
});

export const FirebasePhoneAuthSchema = z.object({
  idToken: z.string().trim().min(20).max(8192),
  displayName: z.string().trim().min(2).max(80).optional(),
  username: z
    .string()
    .trim()
    .min(3)
    .max(32)
    .regex(/^[a-zA-Z0-9_]+$/)
    .toLowerCase()
    .optional(),
  purpose: z.enum(['LOGIN', 'LINK']).default('LOGIN'),
});

export const RecoverWithOtpSchema = z
  .object({
    phoneNumber: E164PhoneSchema,
    code: z.string().trim().regex(/^\d{6}$/, 'Verification code must be 6 digits'),
    password: PasswordSchema,
    confirmPassword: z.string().max(PASSWORD_MAX_LENGTH).optional(),
  })
  .superRefine((data, ctx) => {
    if (data.confirmPassword !== undefined && data.confirmPassword !== data.password) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['confirmPassword'],
        message: 'Passwords do not match',
      });
    }
  });

export const DeleteAccountSchema = z.object({
  password: z.string().min(1).max(128).optional(),
  otpCode: z.string().trim().regex(/^\d{6}$/).optional(),
});

export const NotificationPreferencesSchema = z.object({
  directMessages: z.boolean().default(true),
  groupMessages: z.boolean().default(true),
  announcements: z.boolean().default(true),
  resources: z.boolean().default(true),
  doubts: z.boolean().default(true),
  deadlines: z.boolean().default(true),
  examModeAllowOfficialOnly: z.boolean().default(true),
});
export type NotificationPreferences = z.infer<typeof NotificationPreferencesSchema>;

export const UpdateProfileSchema = z.object({
  displayName: z.string().trim().min(2).max(80).optional(),
  institution: z.string().trim().max(120).nullable().optional(),
  department: z.string().trim().max(100).nullable().optional(),
  graduationYear: z.number().int().min(1980).max(2040).nullable().optional(),
  bio: z.string().trim().max(500).nullable().optional(),
  avatarUrl: z.string().trim().max(500).nullable().optional(),
  showOnlineStatus: z.boolean().optional(),
  allowDirectMessages: z.boolean().optional(),
  phoneDiscoverable: z.boolean().optional(),
  readReceiptsEnabled: z.boolean().optional(),
  groupInvitePolicy: GroupInvitePolicySchema.optional(),
  examModeEnabled: z.boolean().optional(),
  hideNotificationPreviews: z.boolean().optional(),
  notificationPreferences: NotificationPreferencesSchema.partial().optional(),
});

export const RegisterPushTokenSchema = z.object({
  token: z.string().trim().min(10).max(512),
  platform: DevicePlatformSchema.default('ANDROID'),
});

// ======================== MESSAGING SCHEMAS ========================

export const CreateDirectConversationSchema = z.object({
  targetUserId: z.string().uuid(),
});

export const CreateGroupConversationSchema = z.object({
  title: z.string().trim().min(2, 'Group name must be at least 2 characters').max(100),
  description: z.string().trim().max(400).optional(),
  avatarUrl: z.string().trim().max(500).nullable().optional(),
  participantIds: z.array(z.string().uuid()).max(100).default([]),
});

export const CreateGroupInviteSchema = z.object({
  label: z.string().trim().max(60).optional(),
  maxUses: z.number().int().min(1).max(500).nullable().optional(),
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
});

export const JoinGroupByCodeSchema = z.object({
  code: z.string().trim().min(4).max(64),
});

export const TransferGroupOwnershipSchema = z.object({
  newOwnerId: z.string().uuid(),
});

export const UpdateConversationSchema = z.object({
  title: z.string().trim().min(2).max(100).optional(),
  description: z.string().trim().max(400).nullable().optional(),
  avatarUrl: z.string().trim().max(500).nullable().optional(),
  isAnnouncementOnly: z.boolean().optional(),
  postingPolicy: z.enum(['ALL_MEMBERS', 'ADMINS_ONLY']).optional(),
  membersCanInvite: z.boolean().optional(),
});

export const UpdateConversationPreferencesSchema = z.object({
  notificationsMuted: z.boolean().optional(),
  mutedUntil: z.string().datetime().nullable().optional(),
  pinned: z.boolean().optional(),
  markedUnread: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export const SaveDraftSchema = z.object({
  draftBody: z.string().max(4000).nullable(),
});

export const CreatePollSchema = z.object({
  question: z.string().trim().min(2).max(240),
  options: z.array(z.string().trim().min(1).max(120)).min(2).max(8),
  allowMultiple: z.boolean().default(false),
  closesAt: z.string().datetime().nullable().optional(),
});

export const VotePollSchema = z.object({
  optionId: z.string().uuid(),
});

export const BulkMessagesActionSchema = z.object({
  messageIds: z.array(z.string().uuid()).min(1).max(50),
  targetConversationId: z.string().uuid().optional(),
});

export const UpdateGroupParticipantRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MEMBER']),
});

export const AddParticipantsSchema = z.object({
  userIds: z.array(z.string().uuid()).min(1).max(50),
});

export const SendMessageSchema = z
  .object({
    body: z.string().trim().max(4000).default(''),
    attachmentIds: z.array(z.string().uuid()).max(5).default([]),
    replyToId: z.string().uuid().nullable().optional(),
    clientTempId: z.string().trim().max(100).optional(),
  })
  .refine((data) => data.body.length > 0 || data.attachmentIds.length > 0, {
    message: 'Message must contain text or at least one attachment',
  });

export const EditMessageSchema = z.object({
  body: z.string().trim().min(1).max(4000),
});

export const ToggleReactionSchema = z.object({
  emoji: z.string().trim().min(1).max(16),
});

export const ForwardMessageSchema = z
  .object({
    targetConversationId: z.string().uuid().optional(),
    targetConversationIds: z.array(z.string().uuid()).min(1).max(10).optional(),
  })
  .refine((data) => Boolean(data.targetConversationId) || (data.targetConversationIds?.length ?? 0) > 0, {
    message: 'Select at least one destination conversation',
  });

export const CreateBookmarkSchema = z.object({
  note: z.string().trim().max(240).optional(),
});

export const MarkReadSchema = z.object({
  lastReadMessageId: z.string().uuid().optional(),
});

// ======================== SUBJECT / COMMUNITY & UNITS ========================

export const CreateCommunitySchema = z.object({
  name: z.string().trim().min(2).max(80),
  subjectCode: z.string().trim().max(32).optional(),
  subjectKind: SubjectKindSchema.default('PEER_STUDY'),
  institutionId: z.string().uuid().nullable().optional(),
  campusId: z.string().uuid().nullable().optional(),
  departmentId: z.string().uuid().nullable().optional(),
  programmeId: z.string().uuid().nullable().optional(),
  termId: z.string().uuid().nullable().optional(),
  batchSectionId: z.string().uuid().nullable().optional(),
  institution: z.string().trim().max(120).optional(),
  department: z.string().trim().max(100).optional(),
  semester: z.string().trim().max(40).optional(),
  description: z.string().trim().max(500).optional(),
  category: CommunityCategorySchema.default('COURSE'),
  visibility: CommunityVisibilitySchema.default('PUBLIC'),
  requiresApprovalToJoin: z.boolean().optional(),
  allowStudentResources: z.boolean().optional(),
  requireResourceApproval: z.boolean().optional(),
  assignedFacultyIds: z.array(z.string().uuid()).max(20).optional(),
  iconUrl: z.string().trim().max(500).nullable().optional(),
});

export const UpdateCommunitySchema = z.object({
  name: z.string().trim().min(2).max(80).optional(),
  subjectCode: z.string().trim().max(32).nullable().optional(),
  subjectKind: z.enum(['PEER_STUDY', 'PERSONAL']).optional(),
  institution: z.string().trim().max(120).nullable().optional(),
  department: z.string().trim().max(100).nullable().optional(),
  semester: z.string().trim().max(40).nullable().optional(),
  description: z.string().trim().max(500).nullable().optional(),
  category: CommunityCategorySchema.optional(),
  visibility: CommunityVisibilitySchema.optional(),
  requiresApprovalToJoin: z.boolean().optional(),
  allowStudentResources: z.boolean().optional(),
  requireResourceApproval: z.boolean().optional(),
  postingPolicy: z.enum(['ALL_MEMBERS', 'ADMINS_ONLY']).optional(),
  membersCanInvite: z.boolean().optional(),
  iconUrl: z.string().trim().max(500).nullable().optional(),
});

export const CreateCommunityInviteSchema = z.object({
  label: z.string().trim().max(60).optional(),
  maxUses: z.number().int().min(1).max(500).nullable().optional(),
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
});

export const TransferOwnershipSchema = z.object({
  newOwnerId: z.string().uuid(),
});

// ======================== MULTI-TENANT GOVERNANCE SCHEMAS ========================

export const CreateInstitutionSchema = z.object({
  name: z.string().trim().min(2).max(140),
  code: z.string().trim().min(2).max(24).toUpperCase(),
  domain: z.string().trim().max(120).optional(),
});

export const CreateCampusSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(24).toUpperCase(),
});

export const CreateDepartmentSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(24).toUpperCase(),
  campusId: z.string().uuid().nullable().optional(),
});

export const CreateProgrammeSchema = z.object({
  name: z.string().trim().min(2).max(120),
  code: z.string().trim().min(2).max(24).toUpperCase(),
  departmentId: z.string().uuid().nullable().optional(),
  degreeLevel: z.string().trim().min(2).max(32).default('UG'),
});

export const CreateTermSchema = z.object({
  academicYear: z.string().trim().min(4).max(24),
  semester: z.string().trim().min(1).max(32),
  isCurrent: z.boolean().default(true),
});

export const CreateBatchSectionSchema = z.object({
  name: z.string().trim().min(1).max(40),
  intakeYear: z.number().int().min(2000).max(2040),
  departmentId: z.string().uuid().nullable().optional(),
  programmeId: z.string().uuid().nullable().optional(),
  termId: z.string().uuid().nullable().optional(),
});

export const ApplyFacultyVerificationSchema = z.object({
  institutionId: z.string().uuid(),
  departmentId: z.string().uuid().nullable().optional(),
  employeeId: z.string().trim().max(64).optional(),
  note: z.string().trim().max(500).optional(),
});

export const ReviewFacultyVerificationSchema = z.object({
  status: z.enum(['APPROVED', 'REJECTED']),
  reviewNote: z.string().trim().max(500).optional(),
});

export const CreateSubjectAnnouncementSchema = z.object({
  title: z.string().trim().min(2).max(160),
  content: z.string().trim().min(2).max(5000),
  announcementType: AnnouncementCategorySchema.default('GENERAL'),
  targetAudience: AnnouncementAudienceSchema.default('ALL_MEMBERS'),
  attachmentId: z.string().uuid().nullable().optional(),
  deadlineAt: z.string().datetime().nullable().optional(),
  eventStartsAt: z.string().datetime().nullable().optional(),
  addToCalendar: z.boolean().optional(),
  isPinned: z.boolean().default(false),
  isImportant: z.boolean().default(true),
  allowReplies: z.boolean().default(true),
});

export const UpdateSubjectAnnouncementSchema = CreateSubjectAnnouncementSchema.partial();

export const ModerateResourceSchema = z.object({
  moderationStatus: z.enum(['APPROVED', 'REJECTED']),
  moderationNote: z.string().trim().max(500).optional(),
});

export const ResourceFeedbackSchema = z.object({
  isHelpful: z.boolean().default(true),
  comment: z.string().trim().max(500).optional(),
});

export const CreateSubjectUnitSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(400).optional(),
  orderIndex: z.number().int().min(0).max(500).optional(),
});

export const UpdateSubjectUnitSchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(400).nullable().optional(),
  orderIndex: z.number().int().min(0).max(500).optional(),
});

export const JoinCommunitySchema = z.object({
  inviteCode: z.string().trim().min(4).max(32).optional(),
});

export const UpdateMemberRoleSchema = z.object({
  role: z.enum(['ADMIN', 'MODERATOR', 'MEMBER']),
});

export const CreateChannelSchema = z.object({
  title: z
    .string()
    .trim()
    .min(2)
    .max(60)
    .regex(/^[a-zA-Z0-9 _-]+$/, 'Channel name may contain letters, numbers, spaces, hyphens, and underscores'),
  description: z.string().trim().max(400).optional(),
  isPrivate: z.boolean().default(false),
  isAnnouncementOnly: z.boolean().default(false),
});

// ======================== STUDY RESOURCES, READING & NOTES ========================

export const CreateStudyResourceSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  category: ResourceCategorySchema.default('NOTES'),
  courseCode: z.string().trim().max(32).optional(),
  communityId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  folderId: z.string().uuid().nullable().optional(),
  sourceResourceId: z.string().uuid().nullable().optional(),
  attachmentId: z.string().uuid(),
});

export const UpdateStudyResourceSchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  category: ResourceCategorySchema.optional(),
  unitId: z.string().uuid().nullable().optional(),
  folderId: z.string().uuid().nullable().optional(),
});

export const CreatePersonalFolderSchema = z.object({
  name: z.string().trim().min(1).max(80),
  communityId: z.string().uuid().nullable().optional(),
  parentId: z.string().uuid().nullable().optional(),
  color: z.string().trim().max(24).nullable().optional(),
});

export const UpdatePersonalFolderSchema = z.object({
  name: z.string().trim().min(1).max(80).optional(),
  parentId: z.string().uuid().nullable().optional(),
  color: z.string().trim().max(24).nullable().optional(),
});

export const CreateRevisionChecklistSchema = z.object({
  title: z.string().trim().min(1).max(160),
  communityId: z.string().uuid().nullable().optional(),
  folderId: z.string().uuid().nullable().optional(),
  dueAt: z.string().datetime().nullable().optional(),
});

export const UpdateRevisionChecklistSchema = z.object({
  title: z.string().trim().min(1).max(160).optional(),
  completed: z.boolean().optional(),
  dueAt: z.string().datetime().nullable().optional(),
});

export const AddContactSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  phoneNumber: E164PhoneSchema.optional(),
  email: z.string().trim().email().max(255).toLowerCase().optional(),
  contactUserId: z.string().uuid().optional(),
});

export const UpdateContactSchema = z.object({
  displayName: z.string().trim().min(1).max(80),
  phoneNumber: E164PhoneSchema.nullable().optional(),
  email: z.string().trim().email().max(255).toLowerCase().nullable().optional(),
});

export const LookupContactSchema = z.object({
  identifier: z.string().trim().min(3).max(255),
});

export const SyncContactsSchema = z.object({
  contacts: z
    .array(
      z.object({
        displayName: z.string().trim().min(1).max(80),
        phoneNumber: E164PhoneSchema,
      }),
    )
    .max(500),
});

export const CreateContactInviteSchema = z.object({
  label: z.string().trim().max(60).optional(),
  maxUses: z.number().int().min(1).max(200).nullable().optional(),
  expiresInHours: z.number().int().min(1).max(720).nullable().optional(),
});

export const SetEventReminderSchema = z.object({
  minutesBefore: z.number().int().min(0).max(10080).default(30),
});

export const UpdateReadingProgressSchema = z.object({
  lastPage: z.number().int().min(1).max(5000),
  totalPages: z.number().int().min(1).max(5000).nullable().optional(),
});

export const CreatePersonalNoteSchema = z.object({
  title: z.string().trim().min(1).max(120),
  body: z.string().trim().min(1).max(8000),
  communityId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  folderId: z.string().uuid().nullable().optional(),
  resourceId: z.string().uuid().nullable().optional(),
  pdfPage: z.number().int().min(1).max(5000).nullable().optional(),
  messageId: z.string().uuid().nullable().optional(),
  knowledgeCardId: z.string().uuid().nullable().optional(),
});

export const UpdatePersonalNoteSchema = z.object({
  title: z.string().trim().min(1).max(120).optional(),
  body: z.string().trim().min(1).max(8000).optional(),
  folderId: z.string().uuid().nullable().optional(),
});

// ======================== CHAT-TO-KNOWLEDGE ENGINE ========================

export const CreateKnowledgeCardSchema = z.object({
  title: z.string().trim().min(2).max(140),
  topic: z.string().trim().min(1).max(80),
  explanation: z.string().trim().min(3).max(4000),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).default([]),
  scope: KnowledgeScopeSchema.default('PERSONAL'),
  communityId: z.string().uuid().nullable().optional(),
  unitId: z.string().uuid().nullable().optional(),
  sourceConversationId: z.string().uuid().nullable().optional(),
  sourceMessageIds: z.array(z.string().uuid()).max(10).default([]),
  confirmPrivateConsent: z.boolean().default(false),
});

export const UpdateKnowledgeCardSchema = z.object({
  title: z.string().trim().min(2).max(140).optional(),
  topic: z.string().trim().min(1).max(80).optional(),
  explanation: z.string().trim().min(3).max(4000).optional(),
  tags: z.array(z.string().trim().min(1).max(32)).max(10).optional(),
  unitId: z.string().uuid().nullable().optional(),
});

export const ReviewKnowledgeCardSchema = z.object({
  reviewStatus: KnowledgeReviewStatusSchema,
});

// ======================== STRUCTURED DOUBT RESOLUTION ========================

export const CreateQuestionSchema = z.object({
  communityId: z.string().uuid(),
  unitId: z.string().uuid().nullable().optional(),
  topic: z.string().trim().min(1).max(80),
  title: z.string().trim().min(3).max(180),
  body: z.string().trim().min(3).max(4000),
  resourceId: z.string().uuid().nullable().optional(),
  pdfPage: z.number().int().min(1).max(5000).nullable().optional(),
});

export const CreateAnswerSchema = z.object({
  body: z.string().trim().min(2).max(4000),
});

// ======================== REVISION & FLASHCARDS ========================

export const UpdateRevisionProgressSchema = z.object({
  completed: z.boolean(),
  notes: z.string().trim().max(1000).nullable().optional(),
});

export const CreateFlashcardSchema = z.object({
  communityId: z.string().uuid(),
  unitId: z.string().uuid().nullable().optional(),
  knowledgeCardId: z.string().uuid().nullable().optional(),
  front: z.string().trim().min(1).max(500),
  back: z.string().trim().min(1).max(1000),
});

export const RateFlashcardSchema = z.object({
  rating: z.enum(['REPEAT', 'HARD', 'OKAY', 'EASY']),
});

// ======================== CALENDAR & UPLOADS & REPORTS ========================

export const CreateAcademicEventSchema = z.object({
  title: z.string().trim().min(2).max(120),
  description: z.string().trim().max(500).optional(),
  eventType: AcademicEventTypeSchema.default('DEADLINE'),
  startsAt: z.string().datetime(),
  endsAt: z.string().datetime().nullable().optional(),
  location: z.string().trim().max(120).optional(),
  communityId: z.string().uuid().nullable().optional(),
});

export const UpdateAcademicEventSchema = z.object({
  title: z.string().trim().min(2).max(120).optional(),
  description: z.string().trim().max(500).nullable().optional(),
  eventType: AcademicEventTypeSchema.optional(),
  startsAt: z.string().datetime().optional(),
  endsAt: z.string().datetime().nullable().optional(),
  location: z.string().trim().max(120).nullable().optional(),
});

export const PresignUploadSchema = z.object({
  fileName: z.string().trim().min(1).max(200),
  mimeType: z.enum(ALLOWED_UPLOAD_MIME_TYPES),
  sizeBytes: z.number().int().positive().max(MAX_UPLOAD_BYTES),
  durationMs: z.number().int().min(0).max(3_600_000).nullable().optional(),
  isVoiceNote: z.boolean().optional(),
});

export const CreateReportSchema = z.object({
  targetType: ReportTargetTypeSchema,
  targetUserId: z.string().uuid().optional(),
  targetMessageId: z.string().uuid().optional(),
  targetCommunityId: z.string().uuid().optional(),
  targetResourceId: z.string().uuid().optional(),
  reason: z.string().trim().min(3).max(120),
  details: z.string().trim().max(1000).optional(),
});

export const UpdateReportStatusSchema = z.object({
  status: ReportStatusSchema,
});

// ======================== SHARED DTO INTERFACES ========================

export interface PublicUserDTO {
  id: string;
  email?: string | null;
  phoneNumber?: string | null;
  phoneVerifiedAt?: string | null;
  phoneDiscoverable?: boolean;
  readReceiptsEnabled?: boolean;
  groupInvitePolicy?: GroupInvitePolicy;
  hasPassword?: boolean;
  username: string;
  displayName: string;
  avatarUrl: string | null;
  academicRole: AcademicRole;
  platformRole?: PlatformRole;
  isVerifiedFaculty?: boolean;
  institution: string | null;
  department: string | null;
  graduationYear: number | null;
  bio: string | null;
  emailVerifiedAt?: string | null;
  showOnlineStatus?: boolean;
  allowDirectMessages?: boolean;
  examModeEnabled?: boolean;
  hideNotificationPreviews?: boolean;
  notificationPreferences?: NotificationPreferences;
  storageQuotaBytes?: number;
  storageUsedBytes?: number;
  lastSeenAt: string | null;
  isOnline?: boolean;
}

export interface PollOptionDTO {
  id: string;
  text: string;
  voteCount: number;
  hasVoted: boolean;
}

export interface PollDTO {
  id: string;
  question: string;
  allowMultiple: boolean;
  closesAt: string | null;
  totalVotes: number;
  options: PollOptionDTO[];
}

export interface AttachmentDTO {
  id: string;
  originalName: string;
  mimeType: string;
  sizeBytes: number;
  url: string;
  durationMs?: number | null;
  isVoiceNote?: boolean;
}

export interface MessageReceiptSummary {
  deliveredCount: number;
  readCount: number;
  deliveredToUserIds: string[];
  readByUserIds: string[];
}

export interface MessageReactionSummary {
  emoji: string;
  count: number;
  userIds: string[];
}

export interface MessageDTO {
  id: string;
  conversationId: string;
  senderId: string;
  sender: PublicUserDTO;
  clientMessageId?: string | null;
  replyToId: string | null;
  replyTo?: {
    id: string;
    body: string;
    senderDisplayName: string;
    deletedAt: string | null;
  } | null;
  replyCount: number;
  forwardedFromId: string | null;
  forwardedFrom?: {
    id: string;
    senderDisplayName: string;
  } | null;
  poll?: PollDTO | null;
  body: string;
  type: MessageType;
  attachments: AttachmentDTO[];
  receipts: MessageReceiptSummary;
  reactions: MessageReactionSummary[];
  pinnedAt: string | null;
  pinnedById: string | null;
  isBookmarked?: boolean;
  editedAt: string | null;
  deletedAt: string | null;
  createdAt: string;
}

export interface ConversationDTO {
  id: string;
  type: ConversationType;
  title: string | null;
  description: string | null;
  avatarUrl: string | null;
  ownerId?: string | null;
  communityId: string | null;
  communityName?: string | null;
  isPrivate: boolean;
  isAnnouncementOnly: boolean;
  postingPolicy?: 'ALL_MEMBERS' | 'ADMINS_ONLY';
  membersCanInvite?: boolean;
  notificationsMuted: boolean;
  mutedUntil?: string | null;
  pinnedAt?: string | null;
  markedUnread?: boolean;
  clearedAt?: string | null;
  draftBody?: string | null;
  archivedAt: string | null;
  lastMessageAt: string | null;
  unreadCount: number;
  lastMessage: MessageDTO | null;
  participants: Array<{
    userId: string;
    role: 'ADMIN' | 'MEMBER';
    user: PublicUserDTO;
  }>;
}

export interface SubjectUnitDTO {
  id: string;
  communityId: string;
  title: string;
  description: string | null;
  orderIndex: number;
  completed?: boolean;
  notes?: string | null;
}

export interface CommunityDTO {
  id: string;
  name: string;
  slug: string;
  subjectCode: string | null;
  subjectKind: SubjectKind;
  institutionId?: string | null;
  institution: string | null;
  department: string | null;
  semester: string | null;
  description: string | null;
  category: CommunityCategory;
  visibility: CommunityVisibility;
  requiresApprovalToJoin: boolean;
  allowStudentResources: boolean;
  requireResourceApproval: boolean;
  postingPolicy?: string;
  membersCanInvite?: boolean;
  iconUrl: string | null;
  inviteCode?: string | null;
  memberCount: number;
  myRole: CommunityRole | null;
  myStatus?: EnrollmentStatus | null;
  units: SubjectUnitDTO[];
  channels: ConversationDTO[];
}

export interface StudyResourceDTO {
  id: string;
  title: string;
  description: string | null;
  category: ResourceCategory;
  courseCode: string | null;
  communityId: string | null;
  communityName: string | null;
  unitId: string | null;
  unitTitle: string | null;
  folderId?: string | null;
  sourceResourceId?: string | null;
  uploader: PublicUserDTO;
  attachment: AttachmentDTO;
  isOfficial: boolean;
  moderationStatus: ResourceModerationStatus;
  moderationNote?: string | null;
  versionNumber: number;
  parentResourceId: string | null;
  isOutdated: boolean;
  helpfulCount: number;
  hasMarkedHelpful: boolean;
  feedbackCount: number;
  downloadCount: number;
  isBookmarked: boolean;
  lastPage: number | null;
  totalPages: number | null;
  createdAt: string;
}

export interface SubjectAnnouncementDTO {
  id: string;
  communityId: string;
  communityName?: string | null;
  title: string;
  content: string;
  announcementType: AnnouncementCategory;
  targetAudience: AnnouncementAudience;
  author: PublicUserDTO;
  attachment: AttachmentDTO | null;
  deadlineAt: string | null;
  eventStartsAt: string | null;
  linkedEventId: string | null;
  isPinned: boolean;
  isImportant: boolean;
  allowReplies: boolean;
  isRead: boolean;
  readCount: number;
  replies: Array<{
    id: string;
    author: PublicUserDTO;
    body: string;
    createdAt: string;
  }>;
  publishedAt: string;
  editedAt: string | null;
}

export interface InstitutionDTO {
  id: string;
  name: string;
  slug: string;
  code: string;
  domain: string | null;
  isVerified: boolean;
  myRole?: InstitutionRole | null;
  myStatus?: EnrollmentStatus | null;
}

export interface KnowledgeCardDTO {
  id: string;
  title: string;
  topic: string;
  explanation: string;
  tags: string[];
  scope: KnowledgeScope;
  communityId: string | null;
  communityName: string | null;
  unitId: string | null;
  unitTitle: string | null;
  author: PublicUserDTO;
  sourceConversationId: string | null;
  reviewStatus: KnowledgeReviewStatus;
  sources: Array<{
    id: string;
    messageId: string | null;
    sourceAuthor: string;
    quotedBody: string;
  }>;
  votesCount: number;
  hasVoted: boolean;
  isBookmarked: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface AcademicAnswerDTO {
  id: string;
  questionId: string;
  author: PublicUserDTO;
  body: string;
  isFacultyReviewed: boolean;
  votesCount: number;
  hasVoted: boolean;
  isAccepted: boolean;
  createdAt: string;
}

export interface AcademicQuestionDTO {
  id: string;
  communityId: string;
  unitId: string | null;
  unitTitle: string | null;
  topic: string;
  title: string;
  body: string;
  resourceId: string | null;
  resourceTitle: string | null;
  pdfPage: number | null;
  author: PublicUserDTO;
  status: QuestionStatus;
  acceptedAnswerId: string | null;
  votesCount: number;
  hasVoted: boolean;
  answers: AcademicAnswerDTO[];
  createdAt: string;
}

export interface FlashcardDTO {
  id: string;
  communityId: string;
  unitId: string | null;
  knowledgeCardId?: string | null;
  front: string;
  back: string;
  authorId: string;
  myRating?: FlashcardRating;
  reviewCount?: number;
  nextReviewAt?: string | null;
  createdAt: string;
}

export interface CommunityInviteDTO {
  id: string;
  communityId: string;
  code: string;
  label: string | null;
  maxUses: number | null;
  useCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface PersonalNoteDTO {
  id: string;
  communityId: string | null;
  communityName: string | null;
  unitId?: string | null;
  folderId?: string | null;
  resourceId?: string | null;
  pdfPage?: number | null;
  messageId?: string | null;
  knowledgeCardId?: string | null;
  title: string;
  body: string;
  createdAt: string;
  updatedAt: string;
}

export interface PersonalFolderDTO {
  id: string;
  communityId?: string | null;
  parentId: string | null;
  name: string;
  color: string | null;
  itemCount?: number;
  createdAt: string;
  updatedAt: string;
}

export interface RevisionChecklistDTO {
  id: string;
  communityId: string | null;
  folderId: string | null;
  title: string;
  completed: boolean;
  dueAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface ContactDTO {
  id: string;
  contactUserId: string | null;
  displayName: string;
  phoneNumber: string | null;
  email: string | null;
  source: string;
  isRegistered: boolean;
  contactUser: PublicUserDTO | null;
  createdAt: string;
}

export interface ContactLookupResultDTO {
  status: 'FOUND' | 'UNAVAILABLE';
  matchedBy?: 'PHONE' | 'EMAIL' | null;
  user: PublicUserDTO | null;
  canDirectMessage: boolean;
  savedContactId: string | null;
  reason?: string | null;
}

export interface ContactRequestDTO {
  id: string;
  status: 'PENDING' | 'ACCEPTED' | 'DECLINED' | 'CANCELLED';
  message: string | null;
  sender: PublicUserDTO;
  receiver: PublicUserDTO;
  createdAt: string;
}

export interface ContactInviteDTO {
  id: string;
  code: string;
  label: string | null;
  maxUses: number | null;
  useCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface GroupInviteDTO {
  id: string;
  conversationId: string;
  code: string;
  label: string | null;
  maxUses: number | null;
  useCount: number;
  expiresAt: string | null;
  revokedAt: string | null;
  createdAt: string;
}

export interface SessionDeviceDTO {
  id: string;
  deviceName: string;
  browser: string;
  os: string;
  userAgent: string | null;
  ipAddress: string | null;
  lastUsedAt: string;
  createdAt: string;
  expiresAt: string;
  isCurrent: boolean;
}

export interface AcademicEventDTO {
  id: string;
  title: string;
  description: string | null;
  eventType: AcademicEventType;
  startsAt: string;
  endsAt: string | null;
  location: string | null;
  communityId: string | null;
  communityName: string | null;
  createdBy: PublicUserDTO;
  createdAt: string;
}

export interface MessageBookmarkDTO {
  id: string;
  note: string | null;
  createdAt: string;
  message: MessageDTO;
}

export interface NotificationDTO {
  id: string;
  type: NotificationType;
  title: string;
  body: string;
  linkUrl: string | null;
  readAt: string | null;
  createdAt: string;
}

export interface DashboardDTO {
  totalUnreadMessages: number;
  unreadNotifications: number;
  recentConversations: ConversationDTO[];
  joinedCommunities: CommunityDTO[];
  recentAnnouncements: Array<MessageDTO & { communityName: string | null; channelTitle: string | null }>;
  upcomingEvents: AcademicEventDTO[];
  recentResources: StudyResourceDTO[];
  recentNotifications: NotificationDTO[];
}

// ======================== SOCKET.IO CONTRACTS ========================

export interface SocketSendMessagePayload {
  conversationId: string;
  body: string;
  attachmentIds?: string[];
  replyToId?: string | null;
  clientTempId?: string;
}

export interface SocketAck<T = unknown> {
  ok: boolean;
  data?: T;
  error?: string;
}

export interface ClientToServerEvents {
  'conversation:join': (payload: { conversationId: string }, cb?: (ack: SocketAck) => void) => void;
  'conversation:leave': (payload: { conversationId: string }) => void;
  'message:send': (
    payload: SocketSendMessagePayload,
    cb?: (ack: SocketAck<{ message: MessageDTO; clientTempId?: string }>) => void,
  ) => void;
  'typing:start': (payload: { conversationId: string }) => void;
  'typing:stop': (payload: { conversationId: string }) => void;
  'message:delivered': (payload: { conversationId: string; messageIds: string[] }) => void;
  'message:read': (payload: { conversationId: string; lastReadMessageId?: string }) => void;
}

export interface ServerToClientEvents {
  'message:new': (payload: { message: MessageDTO; clientTempId?: string }) => void;
  'message:updated': (payload: { message: MessageDTO }) => void;
  'message:deleted': (payload: { conversationId: string; messageId: string; deletedAt: string }) => void;
  'message:hidden': (payload: { conversationId: string; messageId: string }) => void;
  'poll:updated': (payload: { conversationId: string; messageId: string; poll: PollDTO }) => void;
  'reaction:update': (payload: {
    conversationId: string;
    messageId: string;
    reactions: MessageReactionSummary[];
  }) => void;
  'typing:update': (payload: {
    conversationId: string;
    userId: string;
    displayName: string;
    isTyping: boolean;
    at?: number;
  }) => void;
  'receipt:update': (payload: {
    conversationId: string;
    userId: string;
    messageIds: string[];
    status: 'DELIVERED' | 'READ';
    at: string;
  }) => void;
  'presence:update': (payload: { userId: string; status: 'ONLINE' | 'OFFLINE'; lastSeenAt: string }) => void;
  'notification:new': (payload: { notification: NotificationDTO }) => void;
  'conversation:updated': (payload: { conversationId: string }) => void;
  'conversation:cleared': (payload: { conversationId: string; clearedAt: string }) => void;
  'conversation:deleted': (payload: { conversationId: string }) => void;
  'contacts:updated': () => void;
  'announcement:new': (payload: { communityId: string; announcement: SubjectAnnouncementDTO }) => void;
  'announcement:updated': (payload: { communityId: string; announcement: SubjectAnnouncementDTO }) => void;
  'announcement:deleted': (payload: { communityId: string; announcementId: string }) => void;
  'announcement:read': (payload: { communityId: string; announcementId: string; userId: string; isRead: boolean }) => void;
  'profile:updated': (payload: { userId: string; avatarUrl: string | null; displayName: string }) => void;
}
