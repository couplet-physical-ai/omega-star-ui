//! Just enough zip to open a 1Password `.1pux`: the central directory, stored and deflated
//! entries, a CRC check. Encrypted entries and zip64 archives are refused in a sentence rather
//! than half-read; a .1pux is neither.

use std::io::Read;

use flate2::read::DeflateDecoder;

/// The most one entry may unpack to: far beyond any export, short of a zip bomb.
const MAX_ENTRY: u64 = 512 * 1024 * 1024;

/// Why a zip couldn't be read.
#[derive(Debug, PartialEq, Eq)]
pub enum ZipError {
    /// No end-of-central-directory record, or a record that points outside the file.
    NotZip,
    /// Zip64 or a multi-disk archive.
    Unsupported,
    /// An entry is password-protected.
    Encrypted,
    /// A compression method other than stored (0) or deflate (8).
    Method(u16),
    /// The entry would unpack past `MAX_ENTRY`.
    TooBig,
    /// The data doesn't inflate or doesn't match its CRC.
    Damaged,
    Missing,
}

/// One file in the archive, as the central directory describes it.
#[derive(Debug, Clone)]
pub struct Entry {
    pub name: String,
    flags: u16,
    method: u16,
    crc: u32,
    compressed: u64,
    size: u64,
    local_offset: u64,
}

/// An archive held in memory.
pub struct Zip<'a> {
    bytes: &'a [u8],
    pub entries: Vec<Entry>,
}

fn u16_at(b: &[u8], at: usize) -> Option<u16> {
    Some(u16::from_le_bytes(b.get(at..at + 2)?.try_into().ok()?))
}

fn u32_at(b: &[u8], at: usize) -> Option<u32> {
    Some(u32::from_le_bytes(b.get(at..at + 4)?.try_into().ok()?))
}

impl<'a> Zip<'a> {
    /// Reads the central directory.
    pub fn open(bytes: &'a [u8]) -> Result<Zip<'a>, ZipError> {
        // The end record is the last 22 bytes, unless a comment (up to 64 KiB) follows it.
        const EOCD: u32 = 0x0605_4b50;
        if bytes.len() < 22 {
            return Err(ZipError::NotZip);
        }
        let earliest = bytes.len().saturating_sub(22 + 0xFFFF);
        let end =
            (earliest..=bytes.len() - 22).rev().find(|&i| u32_at(bytes, i) == Some(EOCD)).ok_or(ZipError::NotZip)?;
        // A zip64 locator sits just before the end record.
        if end >= 20 && u32_at(bytes, end - 20) == Some(0x0706_4b50) {
            return Err(ZipError::Unsupported);
        }
        let disk = u16_at(bytes, end + 4).ok_or(ZipError::NotZip)?;
        let cd_disk = u16_at(bytes, end + 6).ok_or(ZipError::NotZip)?;
        let count = u16_at(bytes, end + 10).ok_or(ZipError::NotZip)?;
        let cd_size = u32_at(bytes, end + 12).ok_or(ZipError::NotZip)?;
        let cd_offset = u32_at(bytes, end + 16).ok_or(ZipError::NotZip)?;
        if disk != 0 || cd_disk != 0 {
            return Err(ZipError::Unsupported);
        }
        if count == 0xFFFF || cd_size == 0xFFFF_FFFF || cd_offset == 0xFFFF_FFFF {
            return Err(ZipError::Unsupported);
        }
        let mut at = cd_offset as usize;
        if at.checked_add(cd_size as usize).map_or(true, |e| e > end) {
            return Err(ZipError::NotZip);
        }
        let mut entries = Vec::with_capacity(count as usize);
        for _ in 0..count {
            if u32_at(bytes, at) != Some(0x0201_4b50) {
                return Err(ZipError::NotZip);
            }
            let field = |off: usize| u16_at(bytes, at + off).ok_or(ZipError::NotZip);
            let word = |off: usize| u32_at(bytes, at + off).ok_or(ZipError::NotZip);
            let flags = field(8)?;
            let method = field(10)?;
            let crc = word(16)?;
            let compressed = word(20)?;
            let size = word(24)?;
            let name_len = field(28)? as usize;
            let extra_len = field(30)? as usize;
            let comment_len = field(32)? as usize;
            let local_offset = word(42)?;
            if compressed == 0xFFFF_FFFF || size == 0xFFFF_FFFF || local_offset == 0xFFFF_FFFF {
                return Err(ZipError::Unsupported);
            }
            let name = bytes.get(at + 46..at + 46 + name_len).ok_or(ZipError::NotZip)?;
            entries.push(Entry {
                name: String::from_utf8_lossy(name).into_owned(),
                flags,
                method,
                crc,
                compressed: compressed.into(),
                size: size.into(),
                local_offset: local_offset.into(),
            });
            at += 46 + name_len + extra_len + comment_len;
        }
        Ok(Zip { bytes, entries })
    }

    /// The entry called `name`, unpacked and checked.
    pub fn read(&self, name: &str) -> Result<Vec<u8>, ZipError> {
        let entry = self.entries.iter().find(|e| e.name == name).ok_or(ZipError::Missing)?;
        self.read_entry(entry)
    }

    fn read_entry(&self, e: &Entry) -> Result<Vec<u8>, ZipError> {
        if e.flags & 0x0001 != 0 {
            return Err(ZipError::Encrypted);
        }
        if e.size > MAX_ENTRY {
            return Err(ZipError::TooBig);
        }
        let at = e.local_offset as usize;
        if u32_at(self.bytes, at) != Some(0x0403_4b50) {
            return Err(ZipError::NotZip);
        }
        let name_len = u16_at(self.bytes, at + 26).ok_or(ZipError::NotZip)? as usize;
        let extra_len = u16_at(self.bytes, at + 28).ok_or(ZipError::NotZip)? as usize;
        let start = at + 30 + name_len + extra_len;
        let data = self.bytes.get(start..start + e.compressed as usize).ok_or(ZipError::NotZip)?;
        let out = match e.method {
            0 => data.to_vec(),
            8 => {
                let mut out = Vec::with_capacity(e.size.min(MAX_ENTRY) as usize);
                DeflateDecoder::new(data).take(MAX_ENTRY + 1).read_to_end(&mut out).map_err(|_| ZipError::Damaged)?;
                if out.len() as u64 > MAX_ENTRY {
                    return Err(ZipError::TooBig);
                }
                out
            }
            other => return Err(ZipError::Method(other)),
        };
        let mut crc = flate2::Crc::new();
        crc.update(&out);
        if crc.sum() != e.crc || out.len() as u64 != e.size {
            return Err(ZipError::Damaged);
        }
        Ok(out)
    }
}

/// A zip written in memory, for tests: each entry stored (`deflate: false`) or deflated.
#[cfg(test)]
pub(crate) fn build(entries: &[(&str, &[u8], bool)], encrypted: bool) -> Vec<u8> {
    use std::io::Write;
    let mut out = Vec::new();
    let mut central = Vec::new();
    for (name, data, deflate) in entries {
        let mut crc = flate2::Crc::new();
        crc.update(data);
        let packed = if *deflate {
            let mut enc = flate2::write::DeflateEncoder::new(Vec::new(), flate2::Compression::default());
            enc.write_all(data).unwrap();
            enc.finish().unwrap()
        } else {
            data.to_vec()
        };
        let method: u16 = if *deflate { 8 } else { 0 };
        let flags: u16 = if encrypted { 1 } else { 0 };
        let offset = out.len() as u32;
        let mut common = Vec::new();
        common.extend_from_slice(&20u16.to_le_bytes());
        common.extend_from_slice(&flags.to_le_bytes());
        common.extend_from_slice(&method.to_le_bytes());
        common.extend_from_slice(&[0, 0, 0x21, 0]); // time, date
        common.extend_from_slice(&crc.sum().to_le_bytes());
        common.extend_from_slice(&(packed.len() as u32).to_le_bytes());
        common.extend_from_slice(&(data.len() as u32).to_le_bytes());
        common.extend_from_slice(&(name.len() as u16).to_le_bytes());
        common.extend_from_slice(&0u16.to_le_bytes());
        out.extend_from_slice(&0x0403_4b50u32.to_le_bytes());
        out.extend_from_slice(&common);
        out.extend_from_slice(name.as_bytes());
        out.extend_from_slice(&packed);
        central.extend_from_slice(&0x0201_4b50u32.to_le_bytes());
        central.extend_from_slice(&20u16.to_le_bytes());
        central.extend_from_slice(&common);
        central.extend_from_slice(&[0; 6]); // comment length, disk, internal attributes
        central.extend_from_slice(&[0; 4]); // external attributes
        central.extend_from_slice(&offset.to_le_bytes());
        central.extend_from_slice(name.as_bytes());
    }
    let cd_offset = out.len() as u32;
    out.extend_from_slice(&central);
    out.extend_from_slice(&0x0605_4b50u32.to_le_bytes());
    out.extend_from_slice(&[0; 4]);
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(entries.len() as u16).to_le_bytes());
    out.extend_from_slice(&(central.len() as u32).to_le_bytes());
    out.extend_from_slice(&cd_offset.to_le_bytes());
    out.extend_from_slice(&0u16.to_le_bytes());
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_stored_and_deflated_entries() {
        let text = b"hello hello hello hello hello".as_slice();
        let zip = build(&[("a.txt", text, false), ("dir/b.txt", text, true)], false);
        let z = Zip::open(&zip).unwrap();
        assert_eq!(z.entries.len(), 2);
        assert_eq!(z.read("a.txt").unwrap(), text);
        assert_eq!(z.read("dir/b.txt").unwrap(), text);
        assert_eq!(z.read("c.txt"), Err(ZipError::Missing));
    }

    #[test]
    fn finds_the_end_record_behind_a_comment() {
        let mut zip = build(&[("a.txt", b"x", false)], false);
        let n = zip.len();
        zip[n - 2..].copy_from_slice(&5u16.to_le_bytes());
        zip.extend_from_slice(b"hello");
        assert_eq!(Zip::open(&zip).unwrap().read("a.txt").unwrap(), b"x");
    }

    #[test]
    fn refuses_encrypted_entries_damage_and_non_zips() {
        let zip = build(&[("a.txt", b"secret", false)], true);
        assert_eq!(Zip::open(&zip).unwrap().read("a.txt"), Err(ZipError::Encrypted));
        let mut zip = build(&[("a.txt", b"payload", false)], false);
        zip[30 + 5] ^= 0xFF; // first data byte
        assert_eq!(Zip::open(&zip).unwrap().read("a.txt"), Err(ZipError::Damaged));
        assert_eq!(Zip::open(b"not a zip at all, just some text").err(), Some(ZipError::NotZip));
    }

    #[test]
    fn refuses_zip64() {
        let mut zip = build(&[("a.txt", b"x", false)], false);
        let n = zip.len();
        zip[n - 6..n - 2].copy_from_slice(&0xFFFF_FFFFu32.to_le_bytes());
        assert_eq!(Zip::open(&zip).err(), Some(ZipError::Unsupported));
    }
}
