import { Column, CreateDateColumn, Entity, Index, PrimaryGeneratedColumn, Unique } from 'typeorm';
import { dateType } from './columns';

/** "creator" reminders come from the event settings; "user" reminders are set by the eventee. */
export type ReminderSource = 'creator' | 'user';

@Entity('reminders')
@Unique(['userId', 'eventId', 'offsetMinutes'])
export class Reminder {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @Column()
  userId: string;

  @Index()
  @Column()
  eventId: string;

  @Column({ type: 'integer' })
  offsetMinutes: number;

  /** Absolute time at which the reminder should fire. */
  @Index()
  @Column({ type: dateType })
  remindAt: Date;

  @Column({ type: 'varchar' })
  source: ReminderSource;

  @Column({ type: dateType, nullable: true })
  sentAt: Date | null;

  @CreateDateColumn({ type: dateType })
  createdAt: Date;
}
