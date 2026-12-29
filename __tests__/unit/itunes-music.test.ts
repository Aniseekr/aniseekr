import { describe, expect, it } from 'bun:test';
import { matchTrack, parseThemeSong } from '../../libs/services/itunes-music';

const row = (trackName: string, artistName: string) => ({
  trackId: 1,
  trackName,
  artistName,
  trackViewUrl: 'https://music.apple.com/jp/album/x/1?i=1',
  previewUrl: 'https://audio-ssl.itunes.apple.com/x.m4a',
  artworkUrl100: 'https://is1-ssl.mzstatic.com/100x100bb.jpg',
});

describe('theme song lookup', () => {
  it('reads the title and artist out of a theme line', () => {
    expect(parseThemeSong('"Hacking to the Gate" by いとうかなこ')).toEqual({
      title: 'Hacking to the Gate',
      artist: 'いとうかなこ',
    });
    expect(parseThemeSong('"Cagayake!GIRLS"')).toEqual({ title: 'Cagayake!GIRLS', artist: null });
  });

  it('takes only the song itself, never another version or a cover', () => {
    const song = parseThemeSong('"Hacking to the Gate" by いとうかなこ');
    expect(
      matchTrack(song, [row('Hacking to the Gate (symphonic ver.)', 'いとうかなこ')])
    ).toBeNull();
    expect(matchTrack(song, [row('Hacking to the Gate', 'Some Cover Band')])).toBeNull();
    expect(matchTrack(song, [row('Hacking to the Gate', 'いとうかなこ')])?.id).toBe(1);
  });

  it('matches a unit whose members Bangumi lists, and nothing without an artist', () => {
    const unit = parseThemeSong('"Don\'t say "lazy"" by 桜高軽音部[平沢唯・秋山澪]');
    expect(matchTrack(unit, [row('Don’t say “lazy”', '桜高軽音部')])?.id).toBe(1);
    expect(matchTrack({ title: 'A', artist: null }, [row('A', 'B')])).toBeNull();
  });
});
