export async function encodeScan(file){
  if(!file||file.size>10*1024*1024)throw new Error("Оберіть скан PDF або JPEG розміром до 10 МБ");
  return new Promise((resolve,reject)=>{
    const r=new FileReader();
    r.onload=()=>resolve(String(r.result).split(",")[1]);
    r.onerror=()=>reject(new Error("Не вдалося прочитати файл"));
    r.readAsDataURL(file);
  });
}
