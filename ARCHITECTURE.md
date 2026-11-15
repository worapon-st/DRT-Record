# System Architure

## Application info
This desktop application use to replacing a Google AppScript by improving speed of data caching using SQLite in local yet sharing data together without server using Google Sheet as backup/sync database it can do both Read (Pull and save in device) and Write (for admin large scale management). Also combine statistic visualization for data insight

## Feature/Goal
1. Desktop application, No hosting to server (related to 3)
2. Lightweight and speed
3. Data sync to every local device by same Google Sheet URL
4. Avoid race condition problem by writing in same time
5. Visualize statistic : 
  - vertical bar graph of month/year stat
  - trending of each problem type
  - heatmap correlation between problem type and district
  - horizon bar graph for every stat
  - export portrait pdf report (checkbox selection which stat need + avoid figure/data collapse between page + also show date export in top-right), csv 
6. setting can adjust 
  - type/class adjustment (icon, color, name)
  - Google sheet URL 
  - Officer name adjustment
7. Record adding/adjustment/delete 
  - visualize as card component + show separate each year : ID, AcceptDate, Reporter, Description, District, Type, State (color of top right of card), Officer
  - click to see deep detail
  - sorting date range, search bar, sorting each column, choose descending/ascending mode
  - show current year as default
8. Every adjust/delete record need to explain and select officer who delete, and same to log (in Google sheet)

## Tech-stack
1. Frontend : TypeScript, Tauri (Desktop), HTML, Tailwind CSS
2. Backend  : Golang + Gin
3. Database : SQLite (local/caching), Google Sheet via URL (sync/backup)