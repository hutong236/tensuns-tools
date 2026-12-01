use anyhow::{ensure,Context,Result};
use serde::{Deserialize,Serialize,de::DeserializeOwned};
use std::{path::{Path,PathBuf},io::Write,collections::BTreeMap};
use uuid::Uuid;
#[derive(Debug,Clone,Serialize,Deserialize)]
#[serde(deny_unknown_fields)]
pub struct Profile {pub id:String,pub name:String,pub url:String,pub username:String}
pub fn read_json<T:DeserializeOwned>(path:&Path)->Result<T>{Ok(serde_json::from_reader(std::fs::File::open(path)?)?)}
pub fn write_json<T:Serialize>(path:&Path,value:&T)->Result<()>{
    let mut tmp=tempfile::NamedTempFile::new_in(path.parent().context("missing parent")?)?;
    serde_json::to_writer_pretty(&mut tmp,value)?;writeln!(tmp)?;tmp.as_file().sync_all()?;tmp.persist(path)?;Ok(())
}
pub fn validate_url(url:&str)->Result<String>{
    let parsed=reqwest::Url::parse(url)?;
    ensure!(matches!(parsed.scheme(),"http"|"https")&&parsed.host_str().is_some()&&parsed.username().is_empty()&&parsed.password().is_none()&&parsed.query().is_none()&&parsed.fragment().is_none(),"invalid TenSunS Web URL");
    let url=parsed.as_str().trim_end_matches('/').to_owned();ensure!(!url.ends_with("/api")&&!url.ends_with("/v1"),"use Web base URL");Ok(url)
}
pub fn valid_id(id:&str)->bool{Uuid::parse_str(id).is_ok_and(|x|x.to_string()==id)}
pub struct Profiles{file:PathBuf,pub items:Vec<Profile>,pub default_id:String}
impl Profiles{
    pub fn open(root:&Path,url:&str,username:&str)->Result<Self>{
        let file=root.join("profiles.json");let url=validate_url(url)?;
        let mut items:Vec<Profile>=if file.exists(){read_json(&file)?}else{Vec::new()};
        let mut ids=std::collections::HashSet::new();
        for p in &items{ensure!(valid_id(&p.id)&&ids.insert(&p.id),"invalid profile ID");validate_url(&p.url)?;}
        // Seed a new workspace only when there are no saved connections.
        // An explicitly deleted or edited startup URL must not reappear on restart.
        let default_id=if let Some(p)=items.iter().find(|p|p.url==url&&p.username==username).or_else(||items.first()){p.id.clone()}else{
            let id=Uuid::new_v4().to_string();items.push(Profile{id:id.clone(),name:format!("TenSunS {}",items.len()+1),url,username:username.into()});write_json(&file,&items)?;id
        };
        Ok(Self{file,items,default_id})
    }
    pub fn get(&self,id:Option<&str>)->Result<Profile>{let id=id.unwrap_or(&self.default_id);self.items.iter().find(|p|p.id==id).cloned().context("unknown connection profile")}
    pub fn add(&mut self,name:String,url:String,username:String)->Result<Profile>{
        ensure!(!name.trim().is_empty()&&name.len()<=128&&!username.trim().is_empty()&&username.len()<=256,"invalid profile name or username");
        let url=validate_url(&url)?;
        ensure!(self.items.len()<100,"maximum 100 profiles");
        ensure!(!self.items.iter().any(|p|p.url==url&&p.username==username.trim()),"connection already exists");
        let p=Profile{id:Uuid::new_v4().to_string(),name:name.trim().into(),url,username:username.trim().into()};
        let mut next=self.items.clone();next.push(p.clone());write_json(&self.file,&next)?;self.items=next;Ok(p)
    }
    pub fn update(&mut self,id:&str,name:String,url:String,username:String,active_id:&str)->Result<Profile>{
        let old=self.get(Some(id))?;
        ensure!(!name.trim().is_empty()&&name.len()<=128&&!username.trim().is_empty()&&username.len()<=256,"连接名称或用户名无效");
        let url=validate_url(url.trim())?;
        let username=username.trim().to_owned();
        ensure!(!self.items.iter().any(|p|p.id!=id&&p.url==url&&p.username==username),"连接已存在");
        if old.url!=url||old.username!=username{
            ensure!(id!=active_id,"当前连接仅可修改名称；请切换到其他连接后修改地址或用户名");
            // Do not associate previously recorded snapshots or tasks with another endpoint/account.
            let dir=self.file.parent().context("missing parent")?.join(id);
            match std::fs::symlink_metadata(&dir){
                Ok(meta)=>{
                    ensure!(meta.is_dir()&&!meta.file_type().is_symlink(),"连接目录无效");
                    ensure!(std::fs::read_dir(&dir)?.next().transpose()?.is_none(),"该连接已有历史数据，仅可修改名称；请新增其他环境的连接");
                },
                Err(e) if e.kind()==std::io::ErrorKind::NotFound=>{},
                Err(e)=>return Err(e.into()),
            }
        }
        let p=Profile{id:old.id,name:name.trim().into(),url,username};
        let mut next=self.items.clone();
        let entry=next.iter_mut().find(|p|p.id==id).context("unknown connection profile")?;
        *entry=p.clone();
        write_json(&self.file,&next)?;
        self.items=next;
        Ok(p)
    }
    pub fn delete(&mut self,id:&str,active_id:&str)->Result<()>{
        self.get(Some(id))?;
        ensure!(id!=active_id,"不能删除当前登录连接，请先切换连接");
        ensure!(self.items.len()>1,"至少保留一个连接");
        let mut next=self.items.clone();
        next.retain(|p|p.id!=id);
        let default_id=if self.default_id==id{next[0].id.clone()}else{self.default_id.clone()};
        // Only remove the saved profile. Never delete its UUID data directory.
        write_json(&self.file,&next)?;
        self.items=next;
        self.default_id=default_id;
        Ok(())
    }
}
pub fn profile_dir(root:&Path,id:&str)->Result<PathBuf>{ensure!(valid_id(id),"invalid profile ID");let path=root.join(id);std::fs::create_dir_all(&path)?;ensure!(!std::fs::symlink_metadata(&path)?.file_type().is_symlink(),"profile directory cannot be a symlink");Ok(path)}
pub fn report_counts(report:&str)->BTreeMap<String,usize>{
    let mut latest=BTreeMap::<String,String>::new();
    for line in report.lines(){if let Ok(v)=serde_json::from_str::<serde_json::Value>(line){if let(Some(id),Some(status))=(v["ID"].as_str(),v["status"].as_str()){latest.insert(id.into(),status.into());}}}
    let mut counts=BTreeMap::new();for status in latest.values(){*counts.entry(status.clone()).or_insert(0)+=1;}counts
}
#[derive(Clone,Serialize,Deserialize)]
pub struct Task {pub id:String,pub created:u64,pub state:String,pub exit_code:Option<i32>,#[serde(default)]pub source:Option<crate::snapshots::Ref>}
impl Task{
    pub fn new(id:String)->Self{Self{id,created:std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).unwrap_or_default().as_secs(),state:"running".into(),exit_code:None,source:None}}
    pub fn save(&self,dir:&Path)->Result<()>{write_json(&dir.join(format!("task-{}.json",self.id)),self)}
}
pub fn tasks(dir:&Path)->Result<Vec<Task>>{
    let mut result=Vec::new();
    for e in std::fs::read_dir(dir)?{let e=e?;if !e.file_type()?.is_file(){continue;}let file=e.file_name();let file=file.to_string_lossy();if let Some(id)=file.strip_prefix("task-").and_then(|x|x.strip_suffix(".json")){if valid_id(id){let mut t:Task=read_json(&e.path())?;ensure!(t.id==id,"task ID mismatch");if t.state=="running"{t.state="interrupted".into();}result.push(t);}}}
    result.sort_by(|a,b|b.created.cmp(&a.created).then_with(||b.id.cmp(&a.id)));Ok(result)
}

#[cfg(test)]
mod profile_tests{
    use super::*;
    #[test]
    fn update_preserves_id_and_rejects_duplicate_or_active_identity_change(){
        let root=tempfile::tempdir().unwrap();
        let mut p=Profiles::open(root.path(),"https://a.example","admin").unwrap();
        let active=p.default_id.clone();
        let other=p.add("Other".into(),"https://b.example".into(),"admin".into()).unwrap();
        assert!(p.update(&active,"Renamed".into(),"https://a.example".into(),"admin".into(),&active).is_ok());
        assert!(p.update(&active,"Renamed".into(),"https://c.example".into(),"admin".into(),&active).is_err());
        assert!(p.update(&other.id,"Other".into(),"https://a.example/".into(),"admin".into(),&active).is_err());
        assert!(p.update(&other.id,"Other".into(),"https://user:pass@b.example".into(),"admin".into(),&active).is_err());
        let updated=p.update(&other.id,"Updated".into(),"https://c.example/".into(),"operator".into(),&active).unwrap();
        assert_eq!(updated.id,other.id);
        assert_eq!(updated.url,"https://c.example");
        assert_eq!(updated.username,"operator");
        let reopened=Profiles::open(root.path(),"https://a.example","admin").unwrap();
        assert_eq!(reopened.get(Some(&other.id)).unwrap().name,"Updated");
    }
    #[test]
    fn historical_identity_is_immutable_and_delete_keeps_files(){
        let root=tempfile::tempdir().unwrap();
        let mut p=Profiles::open(root.path(),"https://a.example","admin").unwrap();
        let old=p.default_id.clone();
        let active=p.add("Other".into(),"https://b.example".into(),"admin".into()).unwrap().id;
        let dir=profile_dir(root.path(),&old).unwrap();
        let history=dir.join("history.json");
        std::fs::write(&history,b"history").unwrap();
        assert!(p.update(&old,"Old".into(),"https://c.example".into(),"admin".into(),&active).is_err());
        assert!(p.update(&old,"Renamed".into(),"https://a.example".into(),"admin".into(),&active).is_ok());
        assert!(p.delete(&active,&active).is_err());
        assert!(p.delete("unknown",&active).is_err());
        p.delete(&old,&active).unwrap();
        assert_eq!(p.default_id,active);
        assert_eq!(std::fs::read(&history).unwrap(),b"history");
        let reopened=Profiles::open(root.path(),"https://a.example","admin").unwrap();
        assert_eq!(reopened.items.len(),1);
        assert_eq!(reopened.default_id,active);
        assert!(reopened.get(Some(&old)).is_err());
    }
}
