const MESSAGES = {
  first_fill: [
    "First application with me — exciting! 🚀",
    "We're just getting started! 🌟"
  ],
  fill_success: [
    "{count} fields in {seconds}s. Nice! ⚡",
    "Done! You barely had to do anything 🙌",
    "Boom — filled! ✅"
  ],
  fill_partial: [
    "Almost there! Just a couple quick ones 👇",
    "So close! Help me with these last bits 🎯"
  ],
  fifth_application: [
    "5 applications! Real momentum building 🔥",
    "5 down — you're on a roll! 💪"
  ],
  tenth_application: [
    "10 applications! I barely need to ask you anything now 🚀",
    "Double digits! Your profile is rock solid now 🎉"
  ],
  interview_recorded: [
    "Interview alert! Let's GO! 🎉",
    "That's what I'm talking about! 💪"
  ],
  rejection_recorded: [
    "That one wasn't it — on to the next 💪",
    "Their loss. You've got this 🎯"
  ],
  monday: [
    "New week, new opportunities! 🚀",
    "Monday energy — let's find great roles! 💪"
  ],
  idle_3days: [
    "Hey! Haven't applied in a few days. Your dream job won't apply itself 😄 Ready when you are!",
    "Miss me? 😊 Let's get back to it — great roles are out there!"
  ],
  profile_complete: [
    "Profile looking strong! 💪 The more complete it is the better I fill 🎯",
    "Solid profile! I can fill forms really well now 🚀"
  ],
  onboarding_resume_success: [
    "Ooh nice — I found a lot! ✨",
    "Great resume! Extracted everything I could 📖"
  ],
  onboarding_question_answer: [
    "Perfect — saved! ✅",
    "Got it! ✅",
    "Done — I'll handle that automatically now ✅"
  ],
  onboarding_complete: [
    "You're all set! 🎉",
    "Ready to roll! Let's get you some interviews 🚀"
  ]
};

const LAST_INDEX_KEY = "formpilot_enc_idx";

export function getEncouragement(trigger, context = {}) {
  const pool = MESSAGES[trigger];
  if (!pool || !pool.length) return "";

  const key = `${trigger}_last`;
  if (!getEncouragement._state) {
    getEncouragement._state = { _key: LAST_INDEX_KEY };
  }

  const last = getEncouragement._state[key] ?? -1;
  const next = (last + 1) % pool.length;
  getEncouragement._state[key] = next;

  let msg = pool[next];
  if (context.count !== undefined) {
    msg = msg.replace("{count}", String(context.count));
  }
  if (context.seconds !== undefined) {
    msg = msg.replace("{seconds}", String(context.seconds));
  }
  return msg;
}

