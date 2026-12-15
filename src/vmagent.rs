//! Read-only vmagent target diagnostics; never forwards TenSunS credentials.
use anyhow::{ensure,Context,Result};
use serde::Deserialize;
use serde_json::{json,Value};
use std::{collections::{BTreeMap,BTreeSet},io::Read,time::Duration};

const MAX_RESPONSE:u64=32*1024*1024;

pub fn endpoint(input:&str)->Result<reqwest::Url>{
    ensure!(input.len()<=2048,"vmagent URL 过长");
    let mut url=reqwest::Url::parse(input.trim()).context("无效 vmagent URL")?;
    ensure!(matches!(url.scheme(),"http"|"https")&&url.host_str().is_some()
        &&url.username().is_empty()&&url.password().is_none()&&url.query().is_none()&&url.fragment().is_none(),
        "请输入 HTTP(S) 地址，不允许 URL 内嵌凭据、查询参数或片段");
    let path=url.path().trim_end_matches('/');
    let prefix=path.strip_suffix("/api/v1/targets").or_else(||path.strip_suffix("/targets")).unwrap_or(path);
    let path=format!("{prefix}/api/v1/targets");
    url.set_path(&path);
    url.query_pairs_mut().append_pair("state","active");
    Ok(url)
}

#[derive(Deserialize)]
struct Envelope { status:String, data:TargetData }
#[derive(Deserialize)]
struct TargetData { #[serde(rename="activeTargets")] active:Vec<Target> }
#[derive(Deserialize)]
#[serde(rename_all="camelCase")]
struct Target {
    #[serde(default)] labels:BTreeMap<String,String>,
    health:String,
    #[serde(default)] last_error:String,
    #[serde(default)] scrape_url:String,
    #[serde(default)] last_scrape:Value,
}

fn parse(bytes:&[u8])->Result<Value>{
    let result:Envelope=serde_json::from_slice(bytes).context("vmagent Targets JSON 格式无效")?;
    ensure!(result.status=="success","vmagent Targets API 返回非 success 状态");
    let total=result.data.active.len();
    let mut rows=Vec::new();
    let mut instances=BTreeSet::new();
    let mut job_instances=BTreeSet::new();
    let mut missing=0;
    let mut unknown=0;
    for t in result.data.active{
        if !t.health.eq_ignore_ascii_case("up")&&!t.health.eq_ignore_ascii_case("down"){unknown+=1;}
        if !t.health.eq_ignore_ascii_case("down")&&t.last_error.trim().is_empty(){continue;}
        let instance=t.labels.get("instance").cloned().unwrap_or_default();
        let job=t.labels.get("job").cloned().unwrap_or_default();
        if instance.trim().is_empty(){missing+=1;}else{
            instances.insert(instance.clone());
            job_instances.insert((job.clone(),instance.clone()));
        }
        rows.push(json!({
            "instance":instance,"job":job,
            "health":t.health,"last_error":t.last_error,
            "scrape_url":t.scrape_url,"last_scrape":t.last_scrape
        }));
    }
    rows.sort_by(|a,b|a["job"].as_str().cmp(&b["job"].as_str()).then_with(||a["instance"].as_str().cmp(&b["instance"].as_str())));
    let job_instances=job_instances.into_iter().map(|(job,instance)|json!({"job":job,"instance":instance})).collect::<Vec<_>>();
    Ok(json!({"total":total,"failed":rows.len(),"unique_instances":instances.len(),
        "unique_job_instances":job_instances.len(),"job_instances":job_instances,
        "missing_instance":missing,"unknown_health":unknown,"instances":instances,"rows":rows}))
}

pub fn fetch(url:reqwest::Url,timeout:u64)->Result<Value>{
    let client=reqwest::blocking::Client::builder()
        .timeout(Duration::from_secs(timeout.min(60)))
        .redirect(reqwest::redirect::Policy::none()).build()?;
    let response=client.get(url).send().map_err(|e|anyhow::anyhow!("vmagent 请求失败：{}",e.without_url()))?;
    ensure!(response.status().is_success(),"vmagent HTTP {}",response.status());
    ensure!(response.content_length().unwrap_or(0)<=MAX_RESPONSE,"vmagent 响应超过 32 MiB");
    let mut bytes=Vec::new();
    response.take(MAX_RESPONSE+1).read_to_end(&mut bytes).context("读取 vmagent 响应失败")?;
    ensure!(bytes.len() as u64<=MAX_RESPONSE,"vmagent 响应超过 32 MiB");
    parse(&bytes)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn normalizes_urls(){
        for path in ["","/","/targets","/api/v1/targets","/targets/"]{
            assert_eq!(endpoint(&format!("http://localhost:8429{path}")).unwrap().as_str(),
                "http://localhost:8429/api/v1/targets?state=active");
        }
        assert_eq!(endpoint("https://example.test/vm/targets").unwrap().as_str(),
            "https://example.test/vm/api/v1/targets?state=active");
        for url in ["file:///etc/passwd","http://u:p@localhost:8429","http://localhost:8429/?secret=x","http://localhost:8429/#x"]{
            assert!(endpoint(url).is_err());
        }
    }
    #[test]
    fn filters_and_deduplicates(){
        let v=parse(br#"{"status":"success","data":{"activeTargets":[
            {"labels":{"instance":"host:9100","job":"a"},"health":"down","lastError":"timeout"},
            {"labels":{"instance":"host:9100","job":"b"},"health":"down"},
            {"labels":{"instance":"other"},"health":"up","lastError":"error"},
            {"labels":{"instance":"ok"},"health":"up"},
            {"labels":{"instance":"pending"},"health":"unknown"},
            {"labels":{},"health":"down"}
        ],"droppedTargets":[{"labels":{"instance":"dropped"},"health":"down"}]}}"#).unwrap();
        assert_eq!(v["total"],6);assert_eq!(v["failed"],4);
        assert_eq!(v["unique_instances"],2);assert_eq!(v["missing_instance"],1);
        assert_eq!(v["unknown_health"],1);
        assert_eq!(v["instances"],json!(["host:9100","other"]));
        assert_eq!(v["unique_job_instances"],3);
        assert_eq!(v["job_instances"],json!([{"job":"","instance":"other"},{"job":"a","instance":"host:9100"},{"job":"b","instance":"host:9100"}]));
    }
    #[test]
    fn same_job_pair_is_deduplicated_but_rows_are_not(){
        let v=parse(br#"{"status":"success","data":{"activeTargets":[
          {"labels":{"job":"a","instance":"x"},"health":"down","scrapeUrl":"http://a/1"},
          {"labels":{"job":"a","instance":"x"},"health":"down","scrapeUrl":"http://a/2"},
          {"labels":{"job":"b","instance":"x"},"health":"down"}
        ]}}"#).unwrap();
        assert_eq!(v["failed"],3);assert_eq!(v["unique_job_instances"],2);
        assert_eq!(v["rows"].as_array().unwrap().len(),3);
    }
    #[test]
    fn invalid_is_not_empty_success(){
        assert!(parse(b"{}").is_err());
        assert!(parse(br#"{"status":"error","data":{"activeTargets":[]}}"#).is_err());
        assert!(parse(br#"{"status":"success","data":{}}"#).is_err());
        assert_eq!(parse(br#"{"status":"success","data":{"activeTargets":[]}}"#).unwrap()["failed"],0);
    }
}
