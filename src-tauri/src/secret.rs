//! Ключ Riot API в Диспетчере учётных данных Windows (Credential Manager), а не открытым текстом в файле.
//!
//! Запись типа «Общие учётные данные» (`CRED_TYPE_GENERIC`) с именем [`target`]: Windows хранит её
//! зашифрованной под учётную запись пользователя (DPAPI), видна она только ему — в «Панель управления →
//! Диспетчер учётных данных → Учётные данные Windows». Ключ из записи читается при запуске и после сохранения
//! в настройках; в лог и в UI он не попадает.
//!
//! Dev-сборка пишет в отдельную запись (`LolBuff-dev:…`), чтобы не затереть ключ рабочего приложения.
//! `LOLBUFF_CRED_TARGET` переопределяет имя записи (тесты, вторая копия приложения).

/// Имя записи в Диспетчере учётных данных.
pub fn target() -> String {
    if let Ok(t) = std::env::var("LOLBUFF_CRED_TARGET") {
        if !t.trim().is_empty() {
            return t.trim().to_string();
        }
    }
    if cfg!(debug_assertions) { "LolBuff-dev:riot-api-key" } else { "LolBuff:riot-api-key" }.to_string()
}

#[cfg(windows)]
mod imp {
    use std::ptr;

    use windows_sys::Win32::Foundation::{GetLastError, ERROR_NOT_FOUND, FILETIME};
    use windows_sys::Win32::Security::Credentials::{
        CredDeleteW, CredFree, CredReadW, CredWriteW, CREDENTIALW, CRED_PERSIST_LOCAL_MACHINE, CRED_TYPE_GENERIC,
    };

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn read(target: &str) -> Result<Option<String>, String> {
        let name = wide(target);
        let mut cred: *mut CREDENTIALW = ptr::null_mut();
        // SAFETY: имя — строка с нулём на конце; при успехе CredReadW выделяет структуру, освобождаем её через CredFree.
        unsafe {
            if CredReadW(name.as_ptr(), CRED_TYPE_GENERIC, 0, &mut cred) == 0 {
                let err = GetLastError();
                return if err == ERROR_NOT_FOUND { Ok(None) } else { Err(format!("CredReadW: ошибка {err}")) };
            }
            let c = &*cred;
            let bytes = if c.CredentialBlob.is_null() || c.CredentialBlobSize == 0 {
                Vec::new()
            } else {
                std::slice::from_raw_parts(c.CredentialBlob, c.CredentialBlobSize as usize).to_vec()
            };
            CredFree(cred as *const _);
            match String::from_utf8(bytes) {
                Ok(s) if !s.trim().is_empty() => Ok(Some(s)),
                Ok(_) => Ok(None),
                Err(_) => Err("запись повреждена (не UTF-8)".into()),
            }
        }
    }

    pub fn write(target: &str, secret: &str) -> Result<(), String> {
        let name = wide(target);
        let user = wide("LolBuff");
        let comment = wide("Ключ Riot API для LolBuff");
        let mut blob = secret.as_bytes().to_vec();
        let cred = CREDENTIALW {
            Flags: 0,
            Type: CRED_TYPE_GENERIC,
            TargetName: name.as_ptr() as *mut u16,
            Comment: comment.as_ptr() as *mut u16,
            LastWritten: FILETIME { dwLowDateTime: 0, dwHighDateTime: 0 },
            CredentialBlobSize: blob.len() as u32,
            CredentialBlob: blob.as_mut_ptr(),
            Persist: CRED_PERSIST_LOCAL_MACHINE,
            AttributeCount: 0,
            Attributes: ptr::null_mut(),
            TargetAlias: ptr::null_mut(),
            UserName: user.as_ptr() as *mut u16,
        };
        // SAFETY: все указатели живут до конца вызова; CredWriteW копирует данные.
        let ok = unsafe { CredWriteW(&cred, 0) } != 0;
        // Не держим копию ключа в памяти дольше нужного.
        blob.iter_mut().for_each(|b| *b = 0);
        if ok {
            Ok(())
        } else {
            Err(format!("CredWriteW: ошибка {}", unsafe { GetLastError() }))
        }
    }

    pub fn delete(target: &str) -> Result<(), String> {
        let name = wide(target);
        // SAFETY: имя — строка с нулём на конце.
        unsafe {
            if CredDeleteW(name.as_ptr(), CRED_TYPE_GENERIC, 0) == 0 {
                let err = GetLastError();
                if err != ERROR_NOT_FOUND {
                    return Err(format!("CredDeleteW: ошибка {err}"));
                }
            }
        }
        Ok(())
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn read(_: &str) -> Result<Option<String>, String> {
        Ok(None)
    }
    pub fn write(_: &str, _: &str) -> Result<(), String> {
        Err("хранилище ключа есть только в Windows".into())
    }
    pub fn delete(_: &str) -> Result<(), String> {
        Ok(())
    }
}

/// Сохранённый ключ. `Ok(None)` — записи нет.
pub fn read() -> Result<Option<String>, String> {
    imp::read(&target())
}

pub fn write(secret: &str) -> Result<(), String> {
    imp::write(&target(), secret)
}

/// Удалить запись (нет записи — тоже успех).
pub fn delete() -> Result<(), String> {
    imp::delete(&target())
}

#[cfg(all(test, windows))]
mod tests {
    use super::imp;

    /// Настоящий Credential Manager, но своя временная запись: ключ пользователя не задевается.
    #[test]
    fn roundtrip_in_credential_manager() {
        let t = format!("LolBuff-test:{}", std::process::id());
        assert_eq!(imp::read(&t).unwrap(), None);
        imp::write(&t, "RGAPI-test-ключ").unwrap();
        assert_eq!(imp::read(&t).unwrap().as_deref(), Some("RGAPI-test-ключ"));
        imp::write(&t, "RGAPI-second").unwrap();
        assert_eq!(imp::read(&t).unwrap().as_deref(), Some("RGAPI-second"));
        imp::delete(&t).unwrap();
        assert_eq!(imp::read(&t).unwrap(), None);
        imp::delete(&t).unwrap();
    }
}
