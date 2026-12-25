// What an exam paper is called. The collectors and the classifier build on this
// one list, so a name that one of them accepts is not dropped by the next.
// 「思考题」「参考题」「试题库」 are exercises, not papers.
export const QUESTIONS = '试卷|考卷|真题|考试题|试题(?!库)|(?<![思参])考题|[历往]年[题卷]';
export const PAPER = `期[中末终]|${QUESTIONS}`;

// Notes, review material and guides.
export const NOTES = '笔记|攻略|复习|讲义|考点|知识点|重点|提纲|总结|归纳|整理|速查|速成|突击|小抄|必背|背诵|心得|经验分享|错题|思维导图|公式(?:表|汇总|小结|大全)|(?<![a-z])(?:cheat[-_ ]?sheets?|notes?|review|study[-_ ]guide)(?![a-z])';
