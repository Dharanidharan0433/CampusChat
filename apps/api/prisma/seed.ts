import dotenv from 'dotenv';
import path from 'node:path';
import { PrismaClient } from '@prisma/client';
import bcrypt from 'bcryptjs';

dotenv.config({ path: path.resolve(process.cwd(), '../../.env') });
dotenv.config();

if (process.env.NODE_ENV === 'production') {
  throw new Error('Refusing to run demo seed script in production environment');
}

const prisma = new PrismaClient();

async function main() {
  const passwordHash = await bcrypt.hash('CampusPass123!', 10);

  const faculty = await prisma.user.upsert({
    where: { email: 'dr.sharma@university.edu' },
    update: {},
    create: {
      email: 'dr.sharma@university.edu',
      username: 'dr_sharma',
      passwordHash,
      displayName: 'Dr. Ananya Sharma',
      academicRole: 'FACULTY',
      isVerifiedFaculty: true,
      institution: 'Institute of Technology',
      department: 'Computer Science',
      bio: 'Associate Professor — Distributed Systems & Applied AI.',
      emailVerifiedAt: new Date(),
    },
  });

  const student1 = await prisma.user.upsert({
    where: { email: 'aarav.mehta@university.edu' },
    update: {},
    create: {
      email: 'aarav.mehta@university.edu',
      username: 'aarav_m',
      passwordHash,
      displayName: 'Aarav Mehta',
      academicRole: 'STUDENT',
      institution: 'Institute of Technology',
      department: 'Computer Science',
      graduationYear: 2027,
      bio: 'Final-year CS undergrad & Robotics Club lead.',
      emailVerifiedAt: new Date(),
    },
  });

  const student2 = await prisma.user.upsert({
    where: { email: 'priya.nair@university.edu' },
    update: {},
    create: {
      email: 'priya.nair@university.edu',
      username: 'priya_nair',
      passwordHash,
      displayName: 'Priya Nair',
      academicRole: 'STUDENT',
      institution: 'Institute of Technology',
      department: 'Data Science',
      graduationYear: 2027,
      bio: 'Research assistant in NLP and study group organizer.',
      emailVerifiedAt: new Date(),
    },
  });

  const existingCommunity = await prisma.community.findUnique({
    where: { slug: 'cs-301-distributed-systems' },
  });

  if (!existingCommunity) {
    const community = await prisma.community.create({
      data: {
        name: 'CS-301 Distributed Systems',
        slug: 'cs-301-distributed-systems',
        description: 'Official course hub for lectures, lab discussions, and study materials.',
        category: 'COURSE',
        visibility: 'PUBLIC',
        inviteCode: 'CS301FALL',
        ownerId: faculty.id,
        members: {
          create: [
            { userId: faculty.id, role: 'OWNER' },
            { userId: student1.id, role: 'MODERATOR' },
            { userId: student2.id, role: 'MEMBER' },
          ],
        },
      },
    });

    const general = await prisma.conversation.create({
      data: {
        type: 'CHANNEL',
        title: 'general',
        description: 'Course Q&A and lab partner matching',
        communityId: community.id,
        createdById: faculty.id,
        participants: {
          create: [
            { userId: faculty.id, role: 'ADMIN' },
            { userId: student1.id, role: 'MEMBER' },
            { userId: student2.id, role: 'MEMBER' },
          ],
        },
      },
    });

    await prisma.conversation.create({
      data: {
        type: 'CHANNEL',
        title: 'announcements',
        description: 'Faculty announcements only',
        communityId: community.id,
        isAnnouncementOnly: true,
        createdById: faculty.id,
        participants: {
          create: [
            { userId: faculty.id, role: 'ADMIN' },
            { userId: student1.id, role: 'MEMBER' },
            { userId: student2.id, role: 'MEMBER' },
          ],
        },
      },
    });

    await prisma.message.createMany({
      data: [
        {
          conversationId: general.id,
          senderId: faculty.id,
          body: 'Welcome to CS-301! Please use #study-materials or this channel for Raft consensus questions.',
          type: 'TEXT',
        },
        {
          conversationId: general.id,
          senderId: student1.id,
          body: 'Thanks Dr. Sharma! Looking forward to Lab 2.',
          type: 'TEXT',
        },
      ],
    });

    await prisma.academicEvent.createMany({
      data: [
        {
          title: 'Lab 2: Raft Leader Election Submission',
          description: 'Submit Go/TypeScript implementation and test report via course portal.',
          eventType: 'DEADLINE',
          startsAt: new Date(Date.now() + 3 * 24 * 60 * 60 * 1000),
          communityId: community.id,
          createdById: faculty.id,
        },
        {
          title: 'Distributed Systems Midterm Review Session',
          description: 'Room CS-204 & live Q&A in #general.',
          eventType: 'LECTURE',
          startsAt: new Date(Date.now() + 6 * 24 * 60 * 60 * 1000),
          location: 'Room CS-204',
          communityId: community.id,
          createdById: faculty.id,
        },
      ],
    });
  }

  console.info('✅ Seeded academic users and CS-301 community.');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });
