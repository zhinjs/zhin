import { normalizeSlackReactionName, slackReactionToEmoji } from '../src/slack-reaction.js';

describe('Slack reaction names', () => {
  it.each([
    ['👍', 'thumbsup'], ['❤️', 'heart'], ['❤', 'heart'], ['😂', 'joy'], ['🎉', 'tada'], ['👀', 'eyes'], ['🙏', 'pray'],
    [':white_check_mark:', 'white_check_mark'], ['party-parrot', 'party-parrot'],
  ])('sends %s as %s', (input, name) => {
    expect(normalizeSlackReactionName(input)).toBe(name);
  });

  it.each([['+1', '👍'], ['thumbsup', '👍'], ['heart', '❤️'], ['tada', '🎉'], ['+1::skin-tone-2', '👍'], ['custom', 'custom']])(
    'shows %s as %s', (name, emoji) => {
      expect(slackReactionToEmoji(name)).toBe(emoji);
    },
  );

  it('round-trips every Console quick pick', () => {
    for (const emoji of ['👍', '❤️', '😂', '🎉', '👀', '🙏']) {
      expect(slackReactionToEmoji(normalizeSlackReactionName(emoji))).toBe(emoji);
    }
  });
});
